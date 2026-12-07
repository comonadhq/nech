---- MODULE B07RealtimeAuthorization ----
EXTENDS Naturals

CONSTANTS Convs

VARIABLES
  ticketState,
  ticketConsumes,
  ticketScope,
  principalActive,
  hasReadScope,
  isMember,
  streamState,
  streamScope,
  queuedDomain,
  flushPendingConv,
  verifySnapshotAuth,
  pendingAuthCheck,
  revokedSent,
  unauthorizedDelivered,
  foreignCursorDelivered,
  postRevokeDomainDelivered

vars == <<
  ticketState,
  ticketConsumes,
  ticketScope,
  principalActive,
  hasReadScope,
  isMember,
  streamState,
  streamScope,
  queuedDomain,
  flushPendingConv,
  verifySnapshotAuth,
  pendingAuthCheck,
  revokedSent,
  unauthorizedDelivered,
  foreignCursorDelivered,
  postRevokeDomainDelivered
>>

ScopeDomain == {0} \union Convs
TicketStates == {"absent", "issued", "consumed", "expired"}
StreamStates == {"disconnected", "buffering", "open", "revoked", "closed"}

StreamAuthorized ==
  /\ principalActive
  /\ hasReadScope
  /\ IF streamScope = 0 THEN TRUE ELSE isMember[streamScope]

TypeOK ==
  /\ ticketState \in TicketStates
  /\ ticketConsumes \in 0..2
  /\ ticketScope \in ScopeDomain
  /\ principalActive \in BOOLEAN
  /\ hasReadScope \in BOOLEAN
  /\ isMember \in [Convs -> BOOLEAN]
  /\ streamState \in StreamStates
  /\ streamScope \in ScopeDomain
  /\ queuedDomain \in 0..2
  /\ flushPendingConv \in ScopeDomain
  /\ verifySnapshotAuth \in BOOLEAN
  /\ pendingAuthCheck \in BOOLEAN
  /\ revokedSent \in BOOLEAN
  /\ unauthorizedDelivered \in 0..2
  /\ foreignCursorDelivered \in 0..2
  /\ postRevokeDomainDelivered \in 0..2

TicketSingleUse ==
  ticketConsumes <= 1

NoUnauthorizedDelivery ==
  unauthorizedDelivered = 0

NoCrossParticipantCursor ==
  foreignCursorDelivered = 0

NoPostRevocationDelivery ==
  /\ postRevokeDomainDelivered = 0
  /\ (streamState = "revoked" => queuedDomain = 0)
  /\ (streamState = "closed" => queuedDomain = 0)

Init ==
  /\ ticketState = "absent"
  /\ ticketConsumes = 0
  /\ ticketScope = 0
  /\ principalActive = TRUE
  /\ hasReadScope = TRUE
  /\ isMember = [c \in Convs |-> c = 1]
  /\ streamState = "disconnected"
  /\ streamScope = 0
  /\ queuedDomain = 0
  /\ flushPendingConv = 0
  /\ verifySnapshotAuth = FALSE
  /\ pendingAuthCheck = FALSE
  /\ revokedSent = FALSE
  /\ unauthorizedDelivered = 0
  /\ foreignCursorDelivered = 0
  /\ postRevokeDomainDelivered = 0

IssueTicket(scope) ==
  /\ ticketState = "absent"
  /\ scope \in ScopeDomain
  /\ principalActive
  /\ hasReadScope
  /\ IF scope = 0 THEN TRUE ELSE isMember[scope]
  /\ ticketState' = "issued"
  /\ ticketScope' = scope
  /\ UNCHANGED <<
       ticketConsumes, principalActive, hasReadScope, isMember,
       streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, pendingAuthCheck, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

ExpireTicket ==
  /\ ticketState = "issued"
  /\ ticketState' = "expired"
  /\ UNCHANGED <<
       ticketConsumes, ticketScope, principalActive, hasReadScope, isMember,
       streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, pendingAuthCheck, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

ConsumeTicketAndSubscribe ==
  /\ ticketState = "issued"
  /\ streamState = "disconnected"
  /\ principalActive
  /\ hasReadScope
  /\ IF ticketScope = 0 THEN TRUE ELSE isMember[ticketScope]
  /\ ticketState' = "consumed"
  /\ ticketConsumes' = ticketConsumes + 1
  /\ streamState' = "buffering"
  /\ streamScope' = ticketScope
  /\ UNCHANGED <<
       ticketScope, principalActive, hasReadScope, isMember,
       queuedDomain, flushPendingConv, verifySnapshotAuth, pendingAuthCheck,
       revokedSent, unauthorizedDelivered, foreignCursorDelivered,
       postRevokeDomainDelivered
     >>

ReplayTicketAttempt ==
  /\ ticketState \in {"consumed", "expired"}
  /\ UNCHANGED vars

CompleteInitialVerify ==
  /\ streamState = "buffering"
  /\ IF StreamAuthorized /\ ~pendingAuthCheck
     THEN /\ streamState' = "open"
          /\ UNCHANGED queuedDomain
     ELSE IF ~StreamAuthorized
     THEN /\ streamState' = "closed"
          /\ queuedDomain' = 0
     ELSE /\ UNCHANGED <<streamState, queuedDomain>>
  /\ pendingAuthCheck' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamScope, flushPendingConv, verifySnapshotAuth,
       revokedSent, unauthorizedDelivered, foreignCursorDelivered,
       postRevokeDomainDelivered
     >>

BufferDomainNotification ==
  /\ streamState \in {"buffering", "open"}
  /\ queuedDomain < 2
  /\ queuedDomain' = queuedDomain + 1
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, flushPendingConv, verifySnapshotAuth,
       pendingAuthCheck, revokedSent, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

StartFlushVerify(c) ==
  /\ streamState = "open"
  /\ flushPendingConv = 0
  /\ queuedDomain > 0
  /\ c \in Convs
  /\ (streamScope = 0 \/ streamScope = c)
  /\ flushPendingConv' = c
  /\ verifySnapshotAuth' = (StreamAuthorized /\ isMember[c])
  /\ pendingAuthCheck' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

FinishFlushDeliver ==
  /\ streamState = "open"
  /\ flushPendingConv /= 0
  /\ ~pendingAuthCheck
  /\ verifySnapshotAuth
  /\ LET c == flushPendingConv
         badAuth == (~principalActive \/ ~hasReadScope \/ ~isMember[c] \/ (streamScope /= 0 /\ streamScope /= c))
     IN
     /\ unauthorizedDelivered' = IF badAuth THEN unauthorizedDelivered + 1 ELSE unauthorizedDelivered
     /\ postRevokeDomainDelivered' = IF revokedSent THEN postRevokeDomainDelivered + 1 ELSE postRevokeDomainDelivered
     /\ queuedDomain' = IF queuedDomain > 0 THEN queuedDomain - 1 ELSE 0
  /\ flushPendingConv' = 0
  /\ verifySnapshotAuth' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, pendingAuthCheck, revokedSent,
       foreignCursorDelivered
     >>

FinishFlushAbortOnInFlightAuth ==
  /\ streamState = "open"
  /\ flushPendingConv /= 0
  /\ pendingAuthCheck
  /\ flushPendingConv' = 0
  /\ verifySnapshotAuth' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, queuedDomain, pendingAuthCheck,
       revokedSent, unauthorizedDelivered, foreignCursorDelivered,
       postRevokeDomainDelivered
     >>

FinishFlushDropUnauthorized ==
  /\ streamState = "open"
  /\ flushPendingConv /= 0
  /\ ~pendingAuthCheck
  /\ ~verifySnapshotAuth
  /\ flushPendingConv' = 0
  /\ verifySnapshotAuth' = FALSE
  /\ queuedDomain' = IF queuedDomain > 0 THEN queuedDomain - 1 ELSE 0
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, pendingAuthCheck, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

HandleReadCursor(isSelf) ==
  /\ streamState = "open"
  /\ StreamAuthorized
  /\ isSelf \in BOOLEAN
  /\ IF isSelf
     THEN UNCHANGED foreignCursorDelivered
     ELSE UNCHANGED foreignCursorDelivered
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, pendingAuthCheck, revokedSent,
       unauthorizedDelivered, postRevokeDomainDelivered
     >>

RevokePrincipal ==
  /\ principalActive
  /\ principalActive' = FALSE
  /\ pendingAuthCheck' = TRUE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, hasReadScope, isMember,
       streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, revokedSent, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

DropReadScope ==
  /\ hasReadScope
  /\ hasReadScope' = FALSE
  /\ pendingAuthCheck' = TRUE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, isMember,
       streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, revokedSent, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

RemoveMember(c) ==
  /\ c \in Convs
  /\ isMember[c]
  /\ isMember' = [isMember EXCEPT ![c] = FALSE]
  /\ pendingAuthCheck' = TRUE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       streamState, streamScope, queuedDomain, flushPendingConv,
       verifySnapshotAuth, revokedSent, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

CutOffRevokedStream ==
  /\ streamState = "open"
  /\ ~StreamAuthorized
  /\ streamState' = "revoked"
  /\ queuedDomain' = 0
  /\ flushPendingConv' = 0
  /\ verifySnapshotAuth' = FALSE
  /\ pendingAuthCheck' = FALSE
  /\ revokedSent' = TRUE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamScope, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

StutterTerminal ==
  /\ (~principalActive \/ ~hasReadScope \/ ticketState = "expired" \/ streamState \in {"revoked", "closed"})
  /\ ~(streamState = "open" /\ ~StreamAuthorized)
  /\ UNCHANGED vars

Next ==
  \/ \E s \in ScopeDomain : IssueTicket(s)
  \/ ExpireTicket
  \/ ConsumeTicketAndSubscribe
  \/ ReplayTicketAttempt
  \/ CompleteInitialVerify
  \/ BufferDomainNotification
  \/ \E c \in Convs : StartFlushVerify(c)
  \/ FinishFlushDeliver
  \/ FinishFlushAbortOnInFlightAuth
  \/ FinishFlushDropUnauthorized
  \/ \E isSelf \in BOOLEAN : HandleReadCursor(isSelf)
  \/ RevokePrincipal
  \/ DropReadScope
  \/ \E c \in Convs : RemoveMember(c)
  \/ CutOffRevokedStream
  \/ StutterTerminal

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(CutOffRevokedStream)

RevocationEventuallyCutsOff ==
  []((streamState = "open" /\ ~StreamAuthorized) => <>(streamState = "revoked" /\ revokedSent))

====
