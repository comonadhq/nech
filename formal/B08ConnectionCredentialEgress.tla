-------------------- MODULE B08ConnectionCredentialEgress --------------------
EXTENDS Naturals, FiniteSets

CONSTANTS
  MaxTime,
  CredIds

VARIABLES
  time,
  connState,
  credLock,
  authTarget,
  initialScope,
  nextCredId,
  creds,
  authAfterRevoke,
  authAfterExpiry,
  dnsAnswer,
  rebinds,
  egressPhase,
  pinnedIp,
  deliveredIps,
  followedRedirect

vars == <<
  time,
  connState,
  credLock,
  authTarget,
  initialScope,
  nextCredId,
  creds,
  authAfterRevoke,
  authAfterExpiry,
  dnsAnswer,
  rebinds,
  egressPhase,
  pinnedIp,
  deliveredIps,
  followedRedirect
>>

IpKinds == {"public", "private"}
NonEmptyDns == SUBSET IpKinds \ {{}}
CredStatuses == {"unissued", "active", "expired", "revoked"}
EgressPhases == {"idle", "pinned", "rejected", "done", "refused_redirect"}
CredRecord == [status: CredStatuses, scopes: {1, 2}, expiresAt: 0..(MaxTime + 1), parent: 0..Cardinality(CredIds)]

Min(a, b) == IF a <= b THEN a ELSE b

LiveCreds ==
  {c \in CredIds : creds[c].status = "active" /\ time < creds[c].expiresAt}

HasActiveSuccessor(c) ==
  \E s \in CredIds : creds[s].parent = c /\ creds[s].status = "active"

Init ==
  /\ time = 0
  /\ connState = "active"
  /\ credLock = "free"
  /\ authTarget = 0
  /\ initialScope \in {1, 2}
  /\ nextCredId = 2
  /\ creds = [c \in CredIds |->
        IF c = 1
        THEN [status |-> "active", scopes |-> initialScope, expiresAt |-> MaxTime + 1, parent |-> 0]
        ELSE [status |-> "unissued", scopes |-> 1, expiresAt |-> MaxTime + 1, parent |-> 0]]
  /\ authAfterRevoke = FALSE
  /\ authAfterExpiry = FALSE
  /\ dnsAnswer \in NonEmptyDns
  /\ rebinds = 0
  /\ egressPhase = "idle"
  /\ pinnedIp = "none"
  /\ deliveredIps = {}
  /\ followedRedirect = FALSE

BeginAuth(c) ==
  /\ credLock = "free"
  /\ connState = "active"
  /\ c \in CredIds
  /\ creds[c].status = "active"
  /\ time < creds[c].expiresAt
  /\ credLock' = "auth"
  /\ authTarget' = c
  /\ UNCHANGED <<
       time, connState, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

CompleteAuth ==
  /\ credLock = "auth"
  /\ authTarget \in CredIds
  /\ authAfterRevoke' = (authAfterRevoke \/ creds[authTarget].status = "revoked" \/ connState = "revoked")
  /\ authAfterExpiry' = (authAfterExpiry \/ creds[authTarget].status = "expired" \/ time >= creds[authTarget].expiresAt)
  /\ credLock' = "free"
  /\ authTarget' = 0
  /\ UNCHANGED <<
       time, connState, initialScope, nextCredId, creds,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

RotateCredential(c, overlap) ==
  /\ credLock = "free"
  /\ connState = "active"
  /\ c \in CredIds
  /\ overlap \in {0, 1}
  /\ (overlap = 0 \/ time < MaxTime)
  /\ nextCredId \in CredIds
  /\ creds[c].status = "active"
  /\ time < creds[c].expiresAt
  /\ ~HasActiveSuccessor(c)
  /\ LET n == nextCredId
         p == creds[c].parent
         nextC ==
           IF overlap = 0
           THEN [creds[c] EXCEPT !.status = "revoked"]
           ELSE [creds[c] EXCEPT !.expiresAt = Min(creds[c].expiresAt, time + 1)]
         withNew == [creds EXCEPT ![c] = nextC, ![n] = [status |-> "active", scopes |-> creds[c].scopes, expiresAt |-> MaxTime + 1, parent |-> c]]
     IN creds' =
          IF p \in CredIds /\ creds[p].status = "active"
          THEN [withNew EXCEPT ![p].status = "revoked"]
          ELSE withNew
  /\ nextCredId' = nextCredId + 1
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

RevokeCredential(c) ==
  /\ credLock = "free"
  /\ c \in CredIds
  /\ creds[c].status = "active"
  /\ creds' = [creds EXCEPT ![c].status = "revoked"]
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

RevokeConnection ==
  /\ credLock = "free"
  /\ connState = "active"
  /\ connState' = "revoked"
  /\ UNCHANGED <<
       time, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

ExpireOverlap(c) ==
  /\ credLock = "free"
  /\ c \in CredIds
  /\ creds[c].status = "active"
  /\ time >= creds[c].expiresAt
  /\ creds' = [creds EXCEPT ![c].status = "expired"]
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

Tick ==
  /\ credLock = "free"
  /\ time < MaxTime
  /\ time' = time + 1
  /\ UNCHANGED <<
       connState, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

RebindDns(ans) ==
  /\ rebinds < 2
  /\ ans \in NonEmptyDns
  /\ ans # dnsAnswer
  /\ dnsAnswer' = ans
  /\ rebinds' = rebinds + 1
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       egressPhase, pinnedIp, deliveredIps, followedRedirect
     >>

ResolveAndPin ==
  /\ egressPhase = "idle"
  /\ \A ip \in dnsAnswer : ip = "public"
  /\ pinnedIp' = "public"
  /\ egressPhase' = "pinned"
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, deliveredIps, followedRedirect
     >>

RejectDestination ==
  /\ egressPhase = "idle"
  /\ \E ip \in dnsAnswer : ip = "private"
  /\ egressPhase' = "rejected"
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, pinnedIp, deliveredIps, followedRedirect
     >>

Deliver(outcome) ==
  /\ egressPhase = "pinned"
  /\ outcome \in {"ok", "redirect"}
  /\ IF outcome = "ok"
     THEN /\ deliveredIps' = deliveredIps \cup {pinnedIp}
          /\ egressPhase' = "done"
          /\ followedRedirect' = followedRedirect
     ELSE /\ deliveredIps' = deliveredIps
          /\ egressPhase' = "refused_redirect"
          /\ followedRedirect' = FALSE
  /\ UNCHANGED <<
       time, connState, credLock, authTarget, initialScope, nextCredId, creds,
       authAfterRevoke, authAfterExpiry,
       dnsAnswer, rebinds, pinnedIp
     >>

StutterTerminal ==
  /\ credLock = "free"
  /\ time = MaxTime
  /\ rebinds = 2
  /\ egressPhase \in {"done", "rejected", "refused_redirect"}
  /\ \A c \in CredIds : ~(creds[c].status = "active" /\ time >= creds[c].expiresAt)
  /\ UNCHANGED vars

Next ==
  \/ \E c \in CredIds : BeginAuth(c)
  \/ CompleteAuth
  \/ \E c \in CredIds, ov \in {0, 1} : RotateCredential(c, ov)
  \/ \E c \in CredIds : RevokeCredential(c)
  \/ RevokeConnection
  \/ \E c \in CredIds : ExpireOverlap(c)
  \/ Tick
  \/ \E ans \in NonEmptyDns : RebindDns(ans)
  \/ ResolveAndPin
  \/ RejectDestination
  \/ \E outcome \in {"ok", "redirect"} : Deliver(outcome)
  \/ StutterTerminal

Spec ==
  Init
  /\ [][Next]_vars
  /\ WF_vars(CompleteAuth)
  /\ SF_vars(Tick)
  /\ \A c \in CredIds : SF_vars(ExpireOverlap(c))

TypeOK ==
  /\ time \in 0..MaxTime
  /\ connState \in {"active", "revoked"}
  /\ credLock \in {"free", "auth"}
  /\ authTarget \in (0..Cardinality(CredIds))
  /\ initialScope \in {1, 2}
  /\ nextCredId \in 2..(Cardinality(CredIds) + 1)
  /\ creds \in [CredIds -> CredRecord]
  /\ authAfterRevoke \in BOOLEAN
  /\ authAfterExpiry \in BOOLEAN
  /\ dnsAnswer \in NonEmptyDns
  /\ rebinds \in 0..2
  /\ egressPhase \in EgressPhases
  /\ pinnedIp \in ({"none"} \cup IpKinds)
  /\ deliveredIps \subseteq IpKinds
  /\ followedRedirect \in BOOLEAN

NoAuthAfterRevoke == ~authAfterRevoke

NoAuthAfterExpiry == ~authAfterExpiry

AtMostTwoLiveInLineage == Cardinality(LiveCreds) <= 2

NoScopeEscalation ==
  \A c \in CredIds : creds[c].status # "unissued" => creds[c].scopes <= initialScope

DeliverOnlyToPinnedAllowedIp ==
  \A ip \in deliveredIps : ip = "public"

NoRedirectFollow == ~followedRedirect

OverlapEventuallyEnds ==
  [](Cardinality(LiveCreds) = 2 => <>(Cardinality(LiveCreds) <= 1))

=============================================================================
