---- MODULE AgentOversight ----
EXTENDS Naturals

VARIABLES
  agentOwner,
  agentActive,
  agentInDm,
  readOnlyLock,
  clock,
  receipts,
  auditCount,
  lastReadViewer,
  lastReadOutcome,
  deliveredFrame,
  oauthGrantedKind,
  sseQueue

vars == <<
  agentOwner,
  agentActive,
  agentInDm,
  readOnlyLock,
  clock,
  receipts,
  auditCount,
  lastReadViewer,
  lastReadOutcome,
  deliveredFrame,
  oauthGrantedKind,
  sseQueue
>>

HumanOwners == {"h1", "h2"}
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
  /\ receipts \in [HumanOwners -> 0..3]
  /\ auditCount \in [HumanOwners -> 0..2]
  /\ lastReadViewer \in Viewers
  /\ lastReadOutcome \in {"idle", "allowed", "denied"}
  /\ deliveredFrame \in {"none"} \cup PrivacyKinds
  /\ oauthGrantedKind \in {"none"} \cup OAuthKinds
  /\ sseQueue \in {"empty", "dm_msg"}

OwnerOnlyVisibility ==
  (lastReadOutcome = "allowed") =>
    /\ lastReadViewer \in HumanOwners
    /\ lastReadViewer = agentOwner
    /\ agentActive
    /\ agentInDm

ReadOnlyLockAccess ==
  (lastReadOutcome = "denied" /\ readOnlyLock) =>
    ~(lastReadViewer \in HumanOwners /\ lastReadViewer = agentOwner /\ agentActive /\ agentInDm)

PrivacyAndOAuthBounds ==
  /\ deliveredFrame \notin {"personal_other", "restricted_other"}
  /\ (deliveredFrame /= "none" => (agentOwner = "h1" /\ agentActive /\ agentInDm))
  /\ (oauthGrantedKind /= "none" => (oauthGrantedKind = "owned_agent_mcp" /\ agentOwner = "h1" /\ agentActive))

AuditWindowDedup ==
  \A v \in HumanOwners :
    /\ (clock < 3 => auditCount[v] <= 1)
    /\ (auditCount[v] > 0 => receipts[v] >= 1)
    /\ (receipts[v] >= 1 => auditCount[v] >= 1)

SseQueueCutoff ==
  (sseQueue = "dm_msg") => (agentOwner = "h1" /\ agentActive /\ agentInDm)

Init ==
  /\ agentOwner = "h1"
  /\ agentActive = TRUE
  /\ agentInDm = TRUE
  /\ readOnlyLock = FALSE
  /\ clock = 1
  /\ receipts = [v \in HumanOwners |-> 0]
  /\ auditCount = [v \in HumanOwners |-> 0]
  /\ lastReadViewer = "h1"
  /\ lastReadOutcome = "idle"
  /\ deliveredFrame = "none"
  /\ oauthGrantedKind = "none"
  /\ sseQueue = "empty"

ToggleReadOnlyLock ==
  /\ readOnlyLock' = ~readOnlyLock
  /\ lastReadOutcome' = "idle"
  /\ lastReadViewer' = "h1"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, clock, receipts, auditCount,
       deliveredFrame, oauthGrantedKind, sseQueue
     >>

AdvanceClock ==
  /\ clock < 3
  /\ clock' = clock + 1
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, receipts, auditCount,
       lastReadViewer, lastReadOutcome, deliveredFrame, oauthGrantedKind, sseQueue
     >>

OpenOversight(v) ==
  /\ v \in Viewers
  /\ LET
       granted == v \in HumanOwners /\ v = agentOwner /\ agentActive /\ agentInDm
       shouldEmit == granted /\ v \in HumanOwners /\ (receipts[v] = 0 \/ clock > receipts[v] + 1)
     IN
       /\ lastReadViewer' = v
       /\ lastReadOutcome' = IF granted THEN "allowed" ELSE "denied"
       /\ receipts' = IF shouldEmit THEN [receipts EXCEPT ![v] = clock] ELSE receipts
       /\ auditCount' =
            IF shouldEmit /\ auditCount[v] < 2
            THEN [auditCount EXCEPT ![v] = @ + 1]
            ELSE auditCount
       /\ UNCHANGED <<
            agentOwner, agentActive, agentInDm, readOnlyLock, clock,
            deliveredFrame, oauthGrantedKind, sseQueue
          >>

DeliverPrivacyFrame(pKind) ==
  /\ pKind \in PrivacyKinds
  /\ IF agentOwner = "h1" /\ agentActive /\ agentInDm /\ pKind \in {"shared_msg", "restricted_self"}
     THEN deliveredFrame' = pKind
     ELSE deliveredFrame' = "none"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receipts, auditCount,
       lastReadViewer, lastReadOutcome, oauthGrantedKind, sseQueue
     >>

AuthorizeMemberOAuth(oKind) ==
  /\ oKind \in OAuthKinds
  /\ IF oKind = "owned_agent_mcp" /\ agentOwner = "h1" /\ agentActive
     THEN oauthGrantedKind' = oKind
     ELSE oauthGrantedKind' = "none"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receipts, auditCount,
       lastReadViewer, lastReadOutcome, deliveredFrame, sseQueue
     >>

EnqueueSseFrame ==
  /\ agentOwner = "h1"
  /\ agentActive
  /\ agentInDm
  /\ sseQueue = "empty"
  /\ sseQueue' = "dm_msg"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receipts, auditCount,
       lastReadViewer, lastReadOutcome, deliveredFrame, oauthGrantedKind
     >>

DrainSseFrame ==
  /\ sseQueue = "dm_msg"
  /\ sseQueue' = "empty"
  /\ UNCHANGED <<
       agentOwner, agentActive, agentInDm, readOnlyLock, clock, receipts, auditCount,
       lastReadViewer, lastReadOutcome, deliveredFrame, oauthGrantedKind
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
  /\ lastReadOutcome' = "idle"
  /\ lastReadViewer' = "h1"
  /\ deliveredFrame' = "none"
  /\ oauthGrantedKind' = "none"
  /\ sseQueue' = "empty"
  /\ UNCHANGED <<readOnlyLock, clock, receipts, auditCount>>

Stutter ==
  UNCHANGED vars

Next ==
  \/ ToggleReadOnlyLock
  \/ AdvanceClock
  \/ \E v \in Viewers : OpenOversight(v)
  \/ \E pKind \in PrivacyKinds : DeliverPrivacyFrame(pKind)
  \/ \E oKind \in OAuthKinds : AuthorizeMemberOAuth(oKind)
  \/ EnqueueSseFrame
  \/ DrainSseFrame
  \/ RevokeOrTransferOrRemove
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
