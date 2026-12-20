---- MODULE AgentIdentity ----
EXTENDS Naturals

VARIABLES actor, target, live, name, revision, audits, badWrite, promptLeak
vars == <<actor, target, live, name, revision, audits, badWrite, promptLeak>>
Actors == {"owner", "admin", "member", "adapter", "machine", "contact"}
Targets == {"owned", "other", "service", "foreign", "human"}
Names == {"one", "two"}
CanRename == live /\ ((actor = "owner" /\ target = "owned") \/
                       (actor = "admin" /\ target \in {"owned", "other", "service"}))

Init ==
    /\ actor \in Actors
    /\ target \in Targets
    /\ live = TRUE
    /\ name = "one"
    /\ revision = 0
    /\ audits = 0
    /\ badWrite = FALSE
    /\ promptLeak = FALSE

Rename ==
    /\ revision < 2
    /\ \E expected \in 0..2, requested \in Names :
          /\ CanRename
          /\ expected = revision
          /\ requested # name
          /\ name' = requested
          /\ revision' = revision + 1
          /\ audits' = audits + 1
          /\ badWrite' = (~CanRename \/ expected # revision \/ requested = name)
    /\ UNCHANGED <<actor, target, live, promptLeak>>

Revoke ==
    /\ live' = FALSE
    /\ UNCHANGED <<actor, target, name, revision, audits, badWrite, promptLeak>>

GetPrompt ==
    /\ actor # "contact"
    /\ promptLeak' = (actor = "contact")
    /\ UNCHANGED <<actor, target, live, name, revision, audits, badWrite>>

Next == Rename \/ Revoke \/ GetPrompt
Spec == Init /\ [][Next]_vars
TypeOK == actor \in Actors /\ target \in Targets /\ name \in Names /\ revision \in 0..2
AuthorizedChange == ~badWrite
OneAuditPerRevision == audits = revision
InternalPrompts == ~promptLeak
====
