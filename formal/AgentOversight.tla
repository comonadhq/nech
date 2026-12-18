---- MODULE AgentOversight ----
EXTENDS Naturals

VARIABLES
  agentOwner,
  agentActive,
  agentInDm,
  readOnlyLock,
  clock,
  receiptAt,
  auditCount,
  sseQueue,
  ownerReadViolation,
  privacyViolation,
  memberOAuthViolation

vars == <<
  agentOwner,
  agentActive,
  agentInDm,
  readOnlyLock,
  clock,
  receiptAt,
  auditCount,
  sseQueue,
  ownerReadViolation,
  privacyViolation,
  memberOAuthViolation
>>

Owners == {"h1", "h2", "none"}
Viewers == {"h1", "h2", "admin", "bot"}
PrivacyKinds == {"shared_msg", "personal_other", "restricted_other", "restricted_self"}
OAuthKinds == {"owned_agent_mcp", "other_owner_mcp", "owned_agent_rest", "service_mcp"}

TypeOK ==
  /\ agentOwner \in Owners
  /\ agentActive \in BOOLEAN
  /\ agentInDm \in BOOLEAN
  /\ readOnlyLock \in BOOLEAN
  /\ clock \in 1..3
  /\ receiptAt \in 0..3
  /\ auditCount \in 0..2
  /\ sseQueue \in {"empty", "dm_msg"}
  /\ ownerReadViolation \in BOOLEAN
  /\ privacyViolation \in BOOLEAN
  /\ memberOAuthViolation \in BOOLEAN

OwnerOnlyVisibility ==
  ~ownerReadViolation

PrivacyAndOAuthBounds ==
  ~privacyViolation /\ ~memberOAuthViolation

AuditWindowDedup ==
  /\ (clock < 3 => auditCount <= 1)
  /\ (auditCount <= 2)
  /\ (auditCount > 0 => receiptAt >= 1)
  /\ (receiptAt >= 1 => auditCount >= 1)

SseQueueCutoff ==
  (sseQueue = "dm_msg") => (agentOwner = "h1" /\ agentActive /\ agentInDm)

Init ==
  /\ agentOwner = "h1"
  /\ agentActive = TRUE
  /\ agentInDm = TRUE
  /\ readOnlyLock = FALSE
  /\ clock = 1
  /\ receiptAt = 0
  /\ auditCount = 0
  /\ sseQueue = "empty"
  /\ ownerReadViolation = FALSE
  /\ privacyViolation = FALSE
  /\ memberOAuthViolation = FALSE

ToggleReadOnlyLock ==
  /\ readOnlyLock' = ~readOnlyLock
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, clock, receiptAt, auditCount,
       sseQueue, ownerReadViolation, privacyViolation, memberOAuthViolation
     >>

AdvanceClock ==
  /\ clock < 3
  /\ clock' = clock + 1
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, receiptAt, auditCount,
       sseQueue, ownerReadViolation, privacyViolation, memberOAuthViolation
     >>

OpenOversight(v) ==
  /\ v \in Viewers
  /\ LET
       allowed == v \in {"h1", "h2"} /\ v = agentOwner /\ agentActive /\ agentInDm
       validOwner == v \in {"h1", "h2"} /\ v = agentOwner /\ agentActive /\ agentInDm
       shouldEmit == allowed /\ v = "h1" /\ (receiptAt = 0 \/ clock > receiptAt + 1)
     IN
       /\ ownerReadViolation' = (ownerReadViolation \/ (allowed /\ ~validOwner))
       /\ receiptAt' = IF shouldEmit THEN clock ELSE receiptAt
       /\ auditCount' = IF shouldEmit /\ auditCount < 2 THEN auditCount + 1 ELSE auditCount
       /\ UNCHANGED <<
            agentOwner, agentActive, agentInDm, readOnlyLock, clock,
            sseQueue, privacyViolation, memberOAuthViolation
          >>

CheckPrivacyFrame(pKind) ==
  /\ pKind \in PrivacyKinds
  /\ LET
       delivered == pKind \in {"shared_msg", "restricted_self"}
       permitted == pKind \in {"shared_msg", "restricted_self"}
     IN
       /\ privacyViolation' = (privacyViolation \/ (delivered /\ ~permitted))
       /\ UNCHANGED <<
            agentOwner, agentActive, agentInDm, readOnlyLock, clock, receiptAt,
            auditCount, sseQueue, ownerReadViolation, memberOAuthViolation
          >>

CheckMemberOAuth(oKind) ==
  /\ oKind \in OAuthKinds
  /\ LET
       granted == (oKind = "owned_agent_mcp") /\ agentActive /\ agentOwner = "h1"
       permitted == (oKind = "owned_agent_mcp") /\ agentActive /\ agentOwner = "h1"
     IN
       /\ memberOAuthViolation' = (memberOAuthViolation \/ (granted /\ ~permitted))
       /\ UNCHANGED <<
            agentOwner, agentActive, agentInDm, readOnlyLock, clock, receiptAt,
            auditCount, sseQueue, ownerReadViolation, privacyViolation
          >>

EnqueueSseFrame ==
  /\ agentOwner = "h1"
  /\ agentActive
  /\ agentInDm
  /\ sseQueue = "empty"
  /\ sseQueue' = "dm_msg"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receiptAt,
       auditCount, ownerReadViolation, privacyViolation, memberOAuthViolation
     >>

DrainSseFrame ==
  /\ sseQueue = "dm_msg"
  /\ sseQueue' = "empty"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receiptAt,
       auditCount, ownerReadViolation, privacyViolation, memberOAuthViolation
     >>

RevokeOrTransferOrRemove ==
  /\ \/ /\ agentOwner = "h1"
        /\ agentOwner' \in {"h2", "none"}
        /\ UNCHANGED <<agentActive, agentInDm>>
     \/ /\ agentActive
        /\ agentActive' = FALSE
        /\ UNCHANGED <<agentOwner, agentInDm>>
     \/ /\ agentInDm
        /\ agentInDm' = FALSE
        /\ UNCHANGED <<agentOwner, agentActive>>
  /\ sseQueue' = "empty"
  /\ UNCHANGED <<
       readOnlyLock, clock, receiptAt, auditCount,
       ownerReadViolation, privacyViolation, memberOAuthViolation
     >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ ToggleReadOnlyLock
  \/ AdvanceClock
  \/ \E v \in Viewers : OpenOversight(v)
  \/ \E pKind \in PrivacyKinds : CheckPrivacyFrame(pKind)
  \/ \E oKind \in OAuthKinds : CheckMemberOAuth(oKind)
  \/ EnqueueSseFrame
  \/ DrainSseFrame
  \/ RevokeOrTransferOrRemove
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
