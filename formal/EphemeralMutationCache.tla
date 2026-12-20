----------------------- MODULE EphemeralMutationCache -----------------------
EXTENDS Integers

\* Bounded model of client ephemeral mutation handoff and invite secret dialog
\* visibility (issue #44). MaxRuns = 2 and MaxSessions = 2 cover overlapping
\* submissions, cancel-before-consume interleavings, stale-run settlements,
\* close-while-in-flight late invite tokens, and cache reset eviction.

MaxRuns == 2
MaxSessions == 2
RunIds == 1..MaxRuns
Sessions == 0..MaxSessions

VARIABLES
  runSeq,
  activeRunId,
  pendingPayloadOwner,
  runPhase,
  runSession,
  stolenPayload,
  prematureReset,
  cacheSecret,
  cacheRetainedAfterReset,
  dialogOpen,
  dialogSession,
  issuedLinkSession

vars == <<
  runSeq,
  activeRunId,
  pendingPayloadOwner,
  runPhase,
  runSession,
  stolenPayload,
  prematureReset,
  cacheSecret,
  cacheRetainedAfterReset,
  dialogOpen,
  dialogSession,
  issuedLinkSession
>>

Init ==
  /\ runSeq = 0
  /\ activeRunId = 0
  /\ pendingPayloadOwner = 0
  /\ runPhase = [r \in RunIds |-> "unused"]
  /\ runSession = [r \in RunIds |-> 0]
  /\ stolenPayload = FALSE
  /\ prematureReset = FALSE
  /\ cacheSecret = FALSE
  /\ cacheRetainedAfterReset = FALSE
  /\ dialogOpen = FALSE
  /\ dialogSession = 0
  /\ issuedLinkSession = 0

OpenDialog ==
  /\ ~dialogOpen
  /\ dialogOpen' = TRUE
  /\ issuedLinkSession' = 0
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, prematureReset, cacheSecret, cacheRetainedAfterReset,
       dialogSession
     >>

CloseDialog ==
  /\ dialogOpen
  /\ dialogSession < MaxSessions
  /\ dialogOpen' = FALSE
  /\ dialogSession' = dialogSession + 1
  /\ issuedLinkSession' = 0
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, prematureReset, cacheSecret, cacheRetainedAfterReset
     >>

BeginMutation ==
  /\ activeRunId = 0
  /\ runSeq < MaxRuns
  /\ LET nextId == runSeq + 1 IN
     /\ runSeq' = nextId
     /\ activeRunId' = nextId
     /\ pendingPayloadOwner' = nextId
     /\ runPhase' = [runPhase EXCEPT ![nextId] = "queued"]
     /\ runSession' = [runSession EXCEPT ![nextId] = dialogSession]
     /\ cacheSecret' = cacheSecret
     /\ UNCHANGED <<
          stolenPayload, prematureReset, cacheRetainedAfterReset,
          dialogOpen, dialogSession, issuedLinkSession
        >>

ConsumePayload(r) ==
  /\ r \in RunIds
  /\ runPhase[r] = "queued"
  /\ LET canConsume == (activeRunId = r) /\ (pendingPayloadOwner # 0) IN
     /\ IF canConsume
          THEN /\ stolenPayload' = (stolenPayload \/ (pendingPayloadOwner # r))
               /\ pendingPayloadOwner' = 0
               /\ runPhase' = [runPhase EXCEPT ![r] = "running"]
          ELSE /\ stolenPayload' = stolenPayload
               /\ pendingPayloadOwner' = pendingPayloadOwner
               /\ runPhase' = [runPhase EXCEPT ![r] = "running"]
     /\ UNCHANGED <<
          runSeq, activeRunId, runSession, prematureReset,
          cacheSecret, cacheRetainedAfterReset,
          dialogOpen, dialogSession, issuedLinkSession
        >>

ReceiveInviteToken(r) ==
  /\ r \in RunIds
  /\ runPhase[r] = "running"
  /\ cacheSecret' = cacheSecret
  /\ issuedLinkSession' =
       IF dialogOpen /\ (dialogSession = runSession[r])
         THEN runSession[r] + 1
         ELSE issuedLinkSession
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, prematureReset, cacheRetainedAfterReset,
       dialogOpen, dialogSession
     >>

CancelActiveRun ==
  /\ activeRunId # 0
  /\ activeRunId' = 0
  /\ pendingPayloadOwner' = 0
  /\ UNCHANGED <<
       runSeq, runPhase, runSession, stolenPayload, prematureReset,
       cacheSecret, cacheRetainedAfterReset,
       dialogOpen, dialogSession, issuedLinkSession
     >>

SettleRun(r) ==
  /\ r \in RunIds
  /\ runPhase[r] = "running"
  /\ LET ownsActive == (activeRunId = r) IN
     /\ runPhase' = [runPhase EXCEPT ![r] = "settled"]
     /\ IF ownsActive
          THEN /\ activeRunId' = 0
               /\ pendingPayloadOwner' = 0
               /\ prematureReset' = prematureReset
               /\ cacheRetainedAfterReset' = cacheRetainedAfterReset
          ELSE /\ activeRunId' = activeRunId
               /\ pendingPayloadOwner' = pendingPayloadOwner
               /\ prematureReset' = prematureReset
               /\ cacheRetainedAfterReset' = cacheRetainedAfterReset
     /\ UNCHANGED <<
          runSeq, runSession, stolenPayload, cacheSecret,
          dialogOpen, dialogSession, issuedLinkSession
        >>

Done ==
  /\ runSeq = MaxRuns
  /\ \A r \in RunIds : runPhase[r] = "settled"
  /\ UNCHANGED vars

Next ==
  \/ OpenDialog
  \/ CloseDialog
  \/ BeginMutation
  \/ CancelActiveRun
  \/ \E r \in RunIds :
       \/ ConsumePayload(r)
       \/ ReceiveInviteToken(r)
       \/ SettleRun(r)
  \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ runSeq \in 0..MaxRuns
  /\ activeRunId \in 0..MaxRuns
  /\ pendingPayloadOwner \in 0..MaxRuns
  /\ runPhase \in [RunIds -> {"unused", "queued", "running", "settled"}]
  /\ runSession \in [RunIds -> Sessions]
  /\ stolenPayload \in BOOLEAN
  /\ prematureReset \in BOOLEAN
  /\ cacheSecret \in BOOLEAN
  /\ cacheRetainedAfterReset \in BOOLEAN
  /\ dialogOpen \in BOOLEAN
  /\ dialogSession \in Sessions
  /\ issuedLinkSession \in 0..(MaxSessions + 1)

NoCacheSecret ==
  ~cacheSecret

PayloadAndRunIntegrity ==
  /\ ~stolenPayload
  /\ ~prematureReset
  /\ ((activeRunId = 0) => (pendingPayloadOwner = 0))
  /\ ((activeRunId # 0) => (activeRunId <= runSeq))

InviteLinkSessionBound ==
  /\ ((~dialogOpen) => (issuedLinkSession = 0))
  /\ ((issuedLinkSession # 0) => (issuedLinkSession = dialogSession + 1))

SettledCacheCleared ==
  ~cacheRetainedAfterReset

EphemeralMutationSafety ==
  /\ TypeOK
  /\ NoCacheSecret
  /\ PayloadAndRunIntegrity
  /\ InviteLinkSessionBound
  /\ SettledCacheCleared

=============================================================================
