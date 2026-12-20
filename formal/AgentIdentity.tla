---- MODULE AgentIdentity ----
EXTENDS Naturals

VARIABLES actor, target, live, name, revision, audits,
  lastRenameActor, lastRenameTarget, lastRenameLive,
  lastRenameExpected, lastRenamePrevRevision, lastRenamePrevName,
  lastRenameNewName, lastPromptActor
vars == <<actor, target, live, name, revision, audits,
  lastRenameActor, lastRenameTarget, lastRenameLive,
  lastRenameExpected, lastRenamePrevRevision, lastRenamePrevName,
  lastRenameNewName, lastPromptActor>>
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
    /\ lastRenameActor = "none"
    /\ lastRenameTarget = "none"
    /\ lastRenameLive = TRUE
    /\ lastRenameExpected = 0
    /\ lastRenamePrevRevision = 0
    /\ lastRenamePrevName = "one"
    /\ lastRenameNewName = "two"
    /\ lastPromptActor = "none"

Rename ==
    /\ revision < 2
    /\ \E expected \in 0..2, requested \in Names :
          /\ CanRename
          /\ expected = revision
          /\ requested # name
          /\ name' = requested
          /\ revision' = revision + 1
          /\ audits' = audits + 1
          /\ lastRenameActor' = actor
          /\ lastRenameTarget' = target
          /\ lastRenameLive' = live
          /\ lastRenameExpected' = expected
          /\ lastRenamePrevRevision' = revision
          /\ lastRenamePrevName' = name
          /\ lastRenameNewName' = requested
    /\ UNCHANGED <<actor, target, live, lastPromptActor>>

Revoke ==
    /\ live' = FALSE
    /\ UNCHANGED <<actor, target, name, revision, audits,
         lastRenameActor, lastRenameTarget, lastRenameLive,
         lastRenameExpected, lastRenamePrevRevision, lastRenamePrevName,
         lastRenameNewName, lastPromptActor>>

GetPrompt ==
    /\ actor # "contact"
    /\ lastPromptActor' = actor
    /\ UNCHANGED <<actor, target, live, name, revision, audits,
         lastRenameActor, lastRenameTarget, lastRenameLive,
         lastRenameExpected, lastRenamePrevRevision, lastRenamePrevName,
         lastRenameNewName>>

Next == Rename \/ Revoke \/ GetPrompt
Spec == Init /\ [][Next]_vars
TypeOK ==
    /\ actor \in Actors
    /\ target \in Targets
    /\ name \in Names
    /\ revision \in 0..2
    /\ lastRenameActor \in Actors \cup {"none"}
    /\ lastRenameTarget \in Targets \cup {"none"}
    /\ lastPromptActor \in Actors \cup {"none"}
AuthorizedChange ==
    lastRenameActor = "none" \/
    (/\ lastRenameLive
     /\ ((lastRenameActor = "owner" /\ lastRenameTarget = "owned") \/
         (lastRenameActor = "admin" /\ lastRenameTarget \in {"owned", "other", "service"}))
     /\ lastRenameExpected = lastRenamePrevRevision
     /\ lastRenameNewName # lastRenamePrevName)
OneAuditPerRevision == audits = revision
InternalPrompts == lastPromptActor # "contact"
====
