----------------------- MODULE EphemeralMutationCache -----------------------
EXTENDS Integers

\* Bounded model of client ephemeral mutation handoff, React Query MutationCache
\* contents, observer attachment, GC collection, and invite secret dialog
\* visibility (issue #44). MaxRuns = 2 and MaxSessions = 2 cover cancel-before-
\* consume interleavings, stale settlements, close-while-in-flight late invite
\* tokens, and observer detachment before MutationCache collection.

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
  cacheVars,
  cacheData,
  cacheObserverAttached,
  cachePresent,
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
  cacheVars,
  cacheData,
  cacheObserverAttached,
  cachePresent,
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
  /\ cacheVars = [r \in RunIds |-> "none"]
  /\ cacheData = [r \in RunIds |-> "none"]
  /\ cacheObserverAttached = [r \in RunIds |-> FALSE]
  /\ cachePresent = [r \in RunIds |-> FALSE]
  /\ dialogOpen = FALSE
  /\ dialogSession = 0
  /\ issuedLinkSession = 0

OpenDialog ==
  /\ ~dialogOpen
  /\ dialogOpen' = TRUE
  /\ issuedLinkSession' = 0
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, cacheVars, cacheData, cacheObserverAttached,
       cachePresent, dialogSession
     >>

CloseDialog ==
  /\ dialogOpen
  /\ dialogSession < MaxSessions
  /\ dialogOpen' = FALSE
  /\ dialogSession' = dialogSession + 1
  /\ issuedLinkSession' = 0
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, cacheVars, cacheData, cacheObserverAttached,
       cachePresent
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
     /\ cacheVars' = [cacheVars EXCEPT ![nextId] = "run_id"]
     /\ cacheData' = [cacheData EXCEPT ![nextId] = "none"]
     /\ cachePresent' = [cachePresent EXCEPT ![nextId] = TRUE]
     /\ cacheObserverAttached' = [k \in RunIds |-> k = nextId]
     /\ UNCHANGED <<
          stolenPayload, dialogOpen, dialogSession, issuedLinkSession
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
          runSeq, activeRunId, runSession, cacheVars, cacheData,
          cacheObserverAttached, cachePresent,
          dialogOpen, dialogSession, issuedLinkSession
        >>

ReceiveInviteToken(r) ==
  /\ r \in RunIds
  /\ runPhase[r] = "running"
  /\ cacheData' = [cacheData EXCEPT ![r] = "none"]
  /\ issuedLinkSession' =
       IF dialogOpen /\ (dialogSession = runSession[r])
         THEN runSession[r] + 1
         ELSE issuedLinkSession
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, cacheVars, cacheObserverAttached, cachePresent,
       dialogOpen, dialogSession
     >>

CancelActiveRun ==
  /\ activeRunId # 0
  /\ activeRunId' = 0
  /\ pendingPayloadOwner' = 0
  /\ cacheObserverAttached' = [k \in RunIds |-> FALSE]
  /\ UNCHANGED <<
       runSeq, runPhase, runSession, stolenPayload, cacheVars, cacheData,
       cachePresent, dialogOpen, dialogSession, issuedLinkSession
     >>

SettleRun(r) ==
  /\ r \in RunIds
  /\ runPhase[r] = "running"
  /\ LET ownsActive == (activeRunId = r) IN
     /\ runPhase' = [runPhase EXCEPT ![r] = "settled"]
     /\ IF ownsActive
          THEN /\ activeRunId' = 0
               /\ pendingPayloadOwner' = 0
               /\ cacheObserverAttached' = [cacheObserverAttached EXCEPT ![r] = FALSE]
          ELSE /\ activeRunId' = activeRunId
               /\ pendingPayloadOwner' = pendingPayloadOwner
               /\ cacheObserverAttached' = cacheObserverAttached
     /\ UNCHANGED <<
          runSeq, runSession, stolenPayload, cacheVars, cacheData,
          cachePresent, dialogOpen, dialogSession, issuedLinkSession
        >>

GarbageCollect(r) ==
  /\ r \in RunIds
  /\ cachePresent[r]
  /\ runPhase[r] = "settled"
  /\ ~cacheObserverAttached[r]
  /\ cachePresent' = [cachePresent EXCEPT ![r] = FALSE]
  /\ cacheVars' = [cacheVars EXCEPT ![r] = "none"]
  /\ cacheData' = [cacheData EXCEPT ![r] = "none"]
  /\ UNCHANGED <<
       runSeq, activeRunId, pendingPayloadOwner, runPhase, runSession,
       stolenPayload, cacheObserverAttached,
       dialogOpen, dialogSession, issuedLinkSession
     >>

Done ==
  /\ runSeq = MaxRuns
  /\ \A r \in RunIds : (runPhase[r] = "settled") /\ (~cachePresent[r])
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
       \/ GarbageCollect(r)
  \/ Done

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ runSeq \in 0..MaxRuns
  /\ activeRunId \in 0..MaxRuns
  /\ pendingPayloadOwner \in 0..MaxRuns
  /\ runPhase \in [RunIds -> {"unused", "queued", "running", "settled"}]
  /\ runSession \in [RunIds -> Sessions]
  /\ stolenPayload \in BOOLEAN
  /\ cacheVars \in [RunIds -> {"none", "run_id", "secret"}]
  /\ cacheData \in [RunIds -> {"none", "secret"}]
  /\ cacheObserverAttached \in [RunIds -> BOOLEAN]
  /\ cachePresent \in [RunIds -> BOOLEAN]
  /\ dialogOpen \in BOOLEAN
  /\ dialogSession \in Sessions
  /\ issuedLinkSession \in 0..(MaxSessions + 1)

NoCacheSecret ==
  \A r \in RunIds : (cacheVars[r] # "secret") /\ (cacheData[r] # "secret")

PayloadAndRunIntegrity ==
  /\ ~stolenPayload
  /\ ((activeRunId = 0) => (pendingPayloadOwner = 0))
  /\ ((pendingPayloadOwner # 0) => ((pendingPayloadOwner = activeRunId) /\ (runPhase[pendingPayloadOwner] = "queued")))
  /\ ((activeRunId # 0) => (activeRunId <= runSeq))
  /\ ((activeRunId # 0) => cacheObserverAttached[activeRunId])

InviteLinkSessionBound ==
  /\ ((~dialogOpen) => (issuedLinkSession = 0))
  /\ ((issuedLinkSession # 0) => (issuedLinkSession = dialogSession + 1))

SettledCacheCleared ==
  \A r \in RunIds : (runPhase[r] = "settled") => (~cacheObserverAttached[r])

EphemeralMutationSafety ==
  /\ TypeOK
  /\ NoCacheSecret
  /\ PayloadAndRunIntegrity
  /\ InviteLinkSessionBound
  /\ SettledCacheCleared

=============================================================================
