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
       streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

ExpireTicket ==
  /\ ticketState = "issued"
  /\ ticketState' = "expired"
  /\ UNCHANGED <<
       ticketConsumes, ticketScope, principalActive, hasReadScope, isMember,
       streamState, streamScope, queuedDomain, revokedSent,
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
       queuedDomain, revokedSent, unauthorizedDelivered,
       foreignCursorDelivered, postRevokeDomainDelivered
     >>

CompleteInitialVerify ==
  /\ streamState = "buffering"
  /\ IF StreamAuthorized
     THEN streamState' = "open"
     ELSE streamState' = "closed"
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

BufferDomainNotification ==
  /\ streamState \in {"buffering", "open"}
  /\ queuedDomain < 2
  /\ queuedDomain' = queuedDomain + 1
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

DeliverDomainEvent(c) ==
  /\ streamState = "open"
  /\ c \in Convs
  /\ StreamAuthorized
  /\ isMember[c]
  /\ (streamScope = 0 \/ streamScope = c)
  /\ LET badAuth == (~principalActive \/ ~hasReadScope \/ ~isMember[c] \/ (streamScope /= 0 /\ streamScope /= c)) IN
     /\ unauthorizedDelivered' = IF badAuth THEN unauthorizedDelivered + 1 ELSE unauthorizedDelivered
     /\ postRevokeDomainDelivered' = IF revokedSent THEN postRevokeDomainDelivered + 1 ELSE postRevokeDomainDelivered
     /\ queuedDomain' = IF queuedDomain > 0 THEN queuedDomain - 1 ELSE 0
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, revokedSent, foreignCursorDelivered
     >>

DeliverReadCursor(isSelf) ==
  /\ streamState = "open"
  /\ StreamAuthorized
  /\ isSelf = TRUE
  /\ foreignCursorDelivered' = IF isSelf THEN foreignCursorDelivered ELSE foreignCursorDelivered + 1
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       isMember, streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, postRevokeDomainDelivered
     >>

RevokePrincipal ==
  /\ principalActive
  /\ principalActive' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, hasReadScope, isMember,
       streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

DropReadScope ==
  /\ hasReadScope
  /\ hasReadScope' = FALSE
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, isMember,
       streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

RemoveMember(c) ==
  /\ c \in Convs
  /\ isMember[c]
  /\ isMember' = [isMember EXCEPT ![c] = FALSE]
  /\ UNCHANGED <<
       ticketState, ticketConsumes, ticketScope, principalActive, hasReadScope,
       streamState, streamScope, queuedDomain, revokedSent,
       unauthorizedDelivered, foreignCursorDelivered, postRevokeDomainDelivered
     >>

CutOffRevokedStream ==
  /\ streamState = "open"
  /\ ~StreamAuthorized
  /\ streamState' = "revoked"
  /\ queuedDomain' = 0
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
  \/ CompleteInitialVerify
  \/ BufferDomainNotification
  \/ \E c \in Convs : DeliverDomainEvent(c)
  \/ DeliverReadCursor(TRUE)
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
