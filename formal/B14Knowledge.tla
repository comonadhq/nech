------------------------------ MODULE B14Knowledge ------------------------------
EXTENDS Naturals

CONSTANTS MaxClaims, LeaseTtl

None          == "none"
Procs         == {"p1", "p2", "p3"}
Owner         == [p \in Procs |-> IF p = "p3" THEN "b" ELSE "a"]
CapableAgents == {"a"}
Agents        == {"a", "b"}
PoolStatuses  == {"requested", "accepted", "completed", "cancelled", "expired"}
Terminal      == {"completed", "cancelled", "expired"}
Actions       == {"init", "claim", "renew", "release", "respond", "lease_expire",
                  "stale", "cancel", "expire", "lease_tick", "tick"}

Parties   == {"R", "C", "X"}
Members   == {"R", "C"}
Recipient == "C"
Srcs      == {"s1", "s2", "s3"}
Visible   == [p \in Parties |-> CASE p = "R" -> {"s1"}
                                 [] p = "C" -> {"s1", "s2"}
                                 [] OTHER   -> {"s1", "s3"}]
Outcomes  == {"answered", "partial", "unknown", "restricted", "declined"}
Withheld  == {"unknown", "restricted", "declined"}
KStatuses == {"none", "open", "responded", "cancelled", "expired"}
KTerminal == {"responded", "cancelled", "expired"}

VARIABLES mode,
          rStatus, assignee, token, lease, due, held, completedEpoch, lastAction, lastProc,
          kStatus, asker, rOutcome, rResponder, rSources, kDue, recipientActive, vis,
          lastReader, lastView

poolVars == <<rStatus, assignee, token, lease, due, held, completedEpoch, lastAction, lastProc>>
kVars    == <<kStatus, asker, rOutcome, rResponder, rSources, kDue, recipientActive, vis,
              lastReader, lastView>>
vars     == <<mode, poolVars, kVars>>

TypeOK ==
  /\ mode \in {"pool", "knowledge"}
  /\ rStatus \in PoolStatuses /\ assignee \in Agents \cup {None}
  /\ token \in 0..MaxClaims /\ lease \in 0..LeaseTtl /\ due \in BOOLEAN
  /\ held \in [Procs -> 0..MaxClaims] /\ completedEpoch \in 0..MaxClaims
  /\ lastAction \in Actions /\ lastProc \in Procs \cup {None}
  /\ kStatus \in KStatuses /\ asker \in Parties \cup {None}
  /\ rOutcome \in Outcomes \cup {None} /\ rResponder \in Parties \cup {None}
  /\ rSources \subseteq Srcs /\ kDue \in BOOLEAN /\ recipientActive \in BOOLEAN
  /\ vis \in [Parties -> SUBSET Srcs] /\ \A p \in Parties : vis[p] \subseteq Visible[p]
  /\ lastReader \in Parties \cup {None} /\ lastView \subseteq (Srcs \cup {"redacted"})

Init ==
  /\ mode \in {"pool", "knowledge"}
  /\ rStatus = "requested" /\ assignee = None /\ token = 0 /\ lease = 0 /\ due = FALSE
  /\ held = [p \in Procs |-> 0] /\ completedEpoch = 0 /\ lastAction = "init" /\ lastProc = None
  /\ kStatus = "none" /\ asker = None /\ rOutcome = None /\ rResponder = None
  /\ rSources = {} /\ kDue = FALSE /\ recipientActive = TRUE /\ vis = Visible
  /\ lastReader = None /\ lastView = {}

Claim(p) ==
  /\ mode = "pool"
  /\ rStatus = "requested"
  /\ assignee = None
  /\ ~due
  /\ Owner[p] \in CapableAgents
  /\ token < MaxClaims
  /\ rStatus' = "accepted" /\ assignee' = Owner[p] /\ token' = token + 1
  /\ lease' = LeaseTtl /\ held' = [held EXCEPT ![p] = token + 1]
  /\ lastAction' = "claim" /\ lastProc' = p
  /\ UNCHANGED <<mode, due, completedEpoch, kVars>>

Renew(p) ==
  /\ mode = "pool"
  /\ rStatus = "accepted" /\ ~due /\ lease > 0
  /\ assignee = Owner[p]
  /\ held[p] = token
  /\ lease' = LeaseTtl /\ lastAction' = "renew" /\ lastProc' = p
  /\ UNCHANGED <<mode, rStatus, assignee, token, due, held, completedEpoch, kVars>>

LeaseTick ==
  /\ mode = "pool" /\ rStatus = "accepted" /\ lease > 0
  /\ lease' = lease - 1
  /\ lastAction' = "lease_tick" /\ lastProc' = None
  /\ UNCHANGED <<mode, rStatus, assignee, token, due, held, completedEpoch, kVars>>

LeaseRelease ==
  /\ mode = "pool" /\ rStatus = "accepted" /\ lease = 0 /\ ~due
  /\ rStatus' = "requested" /\ assignee' = None
  /\ lastAction' = "lease_expire" /\ lastProc' = None
  /\ UNCHANGED <<mode, token, lease, due, held, completedEpoch, kVars>>

Release(p) ==
  /\ mode = "pool" /\ rStatus = "accepted" /\ ~due /\ lease > 0
  /\ assignee = Owner[p]
  /\ held[p] = token
  /\ rStatus' = "requested" /\ assignee' = None /\ lease' = 0
  /\ lastAction' = "release" /\ lastProc' = p
  /\ UNCHANGED <<mode, token, due, held, completedEpoch, kVars>>

Respond(p) ==
  /\ mode = "pool" /\ rStatus = "accepted" /\ ~due /\ lease > 0
  /\ assignee = Owner[p]
  /\ held[p] = token
  /\ rStatus' = "completed" /\ completedEpoch' = held[p] /\ lease' = 0
  /\ lastAction' = "respond" /\ lastProc' = p
  /\ UNCHANGED <<mode, assignee, token, due, held, kVars>>

StaleAttempt(p) ==
  /\ mode = "pool" /\ held[p] # 0 /\ rStatus \notin Terminal
  /\ ~(rStatus = "accepted" /\ lease > 0 /\ assignee = Owner[p] /\ held[p] = token)
  /\ lastAction' = "stale" /\ lastProc' = p
  /\ UNCHANGED <<mode, rStatus, assignee, token, lease, due, held, completedEpoch, kVars>>

PoolCancel ==
  /\ mode = "pool" /\ rStatus \in {"requested", "accepted"} /\ ~due
  /\ rStatus' = "cancelled" /\ lease' = 0 /\ lastAction' = "cancel" /\ lastProc' = None
  /\ UNCHANGED <<mode, assignee, token, due, held, completedEpoch, kVars>>

Tick ==
  /\ mode = "pool" /\ ~due /\ rStatus \notin Terminal
  /\ due' = TRUE
  /\ lastAction' = "tick" /\ lastProc' = None
  /\ UNCHANGED <<mode, rStatus, assignee, token, lease, held, completedEpoch, kVars>>

Expire ==
  /\ mode = "pool" /\ due /\ rStatus \in {"requested", "accepted"}
  /\ rStatus' = "expired" /\ lease' = 0 /\ lastAction' = "expire" /\ lastProc' = None
  /\ UNCHANGED <<mode, assignee, token, due, held, completedEpoch, kVars>>

PoolDone == mode = "pool" /\ rStatus \in Terminal /\ UNCHANGED vars

Ask(p) ==
  /\ mode = "knowledge" /\ kStatus = "none"
  /\ p \in Members
  /\ p # Recipient
  /\ kStatus' = "open" /\ asker' = p
  /\ UNCHANGED <<mode, poolVars, rOutcome, rResponder, rSources, kDue, recipientActive, vis,
                 lastReader, lastView>>

Answer(r, o, s) ==
  /\ mode = "knowledge" /\ kStatus = "open" /\ ~kDue /\ recipientActive
  /\ r = Recipient
  /\ s \subseteq vis[r]
  /\ (o \in Withheld) => (s = {})
  /\ kStatus' = "responded" /\ rOutcome' = o /\ rResponder' = r /\ rSources' = s
  /\ UNCHANGED <<mode, poolVars, asker, kDue, recipientActive, vis, lastReader, lastView>>

KCancel ==
  /\ mode = "knowledge" /\ kStatus = "open" /\ ~kDue
  /\ kStatus' = "cancelled"
  /\ UNCHANGED <<mode, poolVars, asker, rOutcome, rResponder, rSources, kDue,
                 recipientActive, vis, lastReader, lastView>>

KTick ==
  /\ mode = "knowledge" /\ kStatus = "open" /\ ~kDue
  /\ kDue' = TRUE
  /\ UNCHANGED <<mode, poolVars, kStatus, asker, rOutcome, rResponder, rSources,
                 recipientActive, vis, lastReader, lastView>>

KExpire ==
  /\ mode = "knowledge" /\ kStatus = "open" /\ kDue
  /\ kStatus' = "expired"
  /\ UNCHANGED <<mode, poolVars, asker, rOutcome, rResponder, rSources, kDue,
                 recipientActive, vis, lastReader, lastView>>

Deactivate ==
  /\ mode = "knowledge" /\ recipientActive
  /\ recipientActive' = FALSE
  /\ UNCHANGED <<mode, poolVars, kStatus, asker, rOutcome, rResponder, rSources, kDue, vis,
                 lastReader, lastView>>

Revoke(p, s) ==
  /\ mode = "knowledge" /\ p \in Members /\ s \in vis[p]
  /\ vis' = [vis EXCEPT ![p] = @ \ {s}]
  /\ lastReader' = None /\ lastView' = {}
  /\ UNCHANGED <<mode, poolVars, kStatus, asker, rOutcome, rResponder, rSources, kDue,
                 recipientActive>>

Read(p) ==
  /\ mode = "knowledge" /\ kStatus = "responded"
  /\ lastReader' = p
  /\ lastView' = IF p \in Members
                   THEN (rSources \cap vis[p])
                        \cup (IF rSources \ vis[p] # {} THEN {"redacted"} ELSE {})
                   ELSE {}
  /\ UNCHANGED <<mode, poolVars, kStatus, asker, rOutcome, rResponder, rSources, kDue,
                 recipientActive, vis>>

KDone == mode = "knowledge" /\ kStatus \in KTerminal /\ UNCHANGED vars

Next ==
  \/ \E p \in Procs : Claim(p) \/ Renew(p) \/ Release(p) \/ Respond(p) \/ StaleAttempt(p)
  \/ LeaseTick \/ LeaseRelease \/ PoolCancel \/ Tick \/ Expire \/ PoolDone
  \/ \E p \in Parties : Ask(p) \/ Read(p)
  \/ \E r \in Parties, o \in Outcomes, s \in SUBSET Srcs : Answer(r, o, s)
  \/ \E p \in Parties, s \in Srcs : Revoke(p, s)
  \/ KCancel \/ KTick \/ KExpire \/ Deactivate \/ KDone

Fairness ==
  /\ WF_vars(Tick) /\ WF_vars(Expire) /\ WF_vars(LeaseTick) /\ WF_vars(LeaseRelease)
  /\ WF_vars(KTick) /\ WF_vars(KExpire)

Spec == Init /\ [][Next]_vars /\ Fairness

PoolShape ==
  /\ (rStatus \in {"accepted", "completed"}) => assignee # None
  /\ (rStatus = "requested") => assignee = None
  /\ (rStatus # "accepted") => lease = 0
PoolAssigneeCapable == assignee \in CapableAgents \cup {None}
CurrentEpochUnique ==
  \A p, q \in Procs : (token > 0 /\ held[p] = token /\ held[q] = token) => p = q
CompletionUnderCurrentEpoch ==
  (rStatus = "completed") => (completedEpoch = token /\ completedEpoch > 0)

ResponderIsRecipient      == rResponder \in {None, Recipient}
SourcesVisibleToResponder == (rResponder # None) => (rSources \subseteq Visible[rResponder])
WithheldCarriesNoSources  == (rOutcome \in Withheld) => (rSources = {})
AskerIsMember             == (kStatus # "none") => (asker \in Members \ {Recipient})
ResponseIffResponded      == (kStatus = "responded") <=> (rOutcome # None)
ReadNeverLeaks ==
  (lastReader # None) =>
    /\ lastView \subseteq vis[lastReader] \cup {"redacted"}
    /\ (lastReader \notin Members) => (lastView = {})

TokenMonotonic == [][token' >= token]_vars
TerminalAbsorbing ==
  /\ [][(rStatus \in Terminal) => (rStatus' = rStatus)]_vars
  /\ [][(kStatus \in KTerminal) => (kStatus' = kStatus /\ rOutcome' = rOutcome
                                    /\ rSources' = rSources /\ rResponder' = rResponder)]_vars
LeaseExpiryReturnsToPool ==
  [][(rStatus = "accepted" /\ rStatus' = "requested") => (assignee' = None /\ token' = token)]_vars
PoolActionsRequireLiveLease ==
  [][(lastAction' \in {"renew", "release", "respond"}) => (lease > 0 /\ ~due /\ rStatus = "accepted" /\ assignee = Owner[lastProc'])]_vars
StaleCannotAct ==
  [][(lastAction' \in {"renew", "release", "respond"}) => (held[lastProc'] = token /\ Owner[lastProc'] = assignee)]_vars
LeaseExpireRequiresZeroLease ==
  [][(lastAction' = "lease_expire") => (lease = 0 /\ ~due /\ rStatus = "accepted")]_vars
OverallExpiryAbsorbs ==
  [][(due /\ rStatus \in {"requested", "accepted"}) => rStatus' \in {rStatus, "expired"}]_vars
KnowledgeExpiryAbsorbs ==
  [][(kDue /\ kStatus = "open") => kStatus' \in {"open", "expired"}]_vars
AnswerRequiresLiveAccess ==
  [][(kStatus = "open" /\ kStatus' = "responded") => (recipientActive /\ rSources' \subseteq vis[rResponder'])]_vars
PoolTerminates      == [](mode = "pool" => <>(rStatus \in Terminal))
KnowledgeTerminates == (kStatus = "open") ~> (kStatus \in KTerminal)
=================================================================================
