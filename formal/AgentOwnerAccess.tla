---- MODULE AgentOwnerAccess ----
EXTENDS Naturals

CONSTANTS People, Managers, Nobody

VARIABLES kind, owner, connected, caller, decision, stored, refusals, refusedRevokes, ownerChanges, recorded

vars == <<kind, owner, connected, caller, decision, stored, refusals, refusedRevokes, ownerChanges, recorded>>

Answers == [person : People, rightful : BOOLEAN]

MayActAs(person) ==
  IF kind = "agent" THEN owner = person ELSE person \in Managers

Init ==
  /\ kind \in {"agent", "service"}
  /\ owner \in People \cup {Nobody}
  /\ connected = TRUE
  /\ caller = Nobody
  /\ decision = "none"
  /\ stored = {}
  /\ refusals = {}
  /\ refusedRevokes = {}
  /\ ownerChanges = 0
  /\ recorded = 0

LockRows(person) ==
  /\ caller = Nobody
  /\ connected
  /\ caller' = person
  /\ UNCHANGED <<kind, owner, connected, decision, stored, refusals, refusedRevokes, ownerChanges, recorded>>

CheckRule ==
  /\ caller # Nobody
  /\ decision = "none"
  /\ decision' = IF MayActAs(caller) THEN "permitted" ELSE "refused"
  /\ UNCHANGED <<kind, owner, connected, caller, stored, refusals, refusedRevokes, ownerChanges, recorded>>

StoreAccess ==
  /\ decision = "permitted"
  /\ stored' = stored \cup {[person |-> caller, rightful |-> MayActAs(caller)]}
  /\ caller' = Nobody
  /\ decision' = "none"
  /\ UNCHANGED <<kind, owner, connected, refusals, refusedRevokes, ownerChanges, recorded>>

Refuse ==
  /\ decision = "refused"
  /\ refusals' = refusals \cup {[person |-> caller, rightful |-> MayActAs(caller)]}
  /\ caller' = Nobody
  /\ decision' = "none"
  /\ UNCHANGED <<kind, owner, connected, stored, refusedRevokes, ownerChanges, recorded>>

RevokeAccess(person) ==
  /\ caller = Nobody
  /\ connected
  /\ LET permitted == person \in Managers \/ MayActAs(person) IN
     /\ connected' = ~permitted
     /\ refusedRevokes' = IF permitted THEN refusedRevokes ELSE refusedRevokes \cup {person}
  /\ UNCHANGED <<kind, owner, caller, decision, stored, refusals, ownerChanges, recorded>>

ChangeOwner(person, next) ==
  /\ caller = Nobody
  /\ person \in Managers
  /\ next # owner
  /\ ownerChanges < 2
  /\ owner' = next
  /\ ownerChanges' = ownerChanges + 1
  /\ recorded' = recorded + 1
  /\ UNCHANGED <<kind, connected, caller, decision, stored, refusals, refusedRevokes>>

Rest ==
  /\ caller = Nobody
  /\ ~connected
  /\ UNCHANGED vars

Next ==
  \/ \E person \in People : LockRows(person)
  \/ CheckRule
  \/ StoreAccess
  \/ Refuse
  \/ \E person \in People : RevokeAccess(person)
  \/ \E person \in People, next \in People \cup {Nobody} : ChangeOwner(person, next)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ kind \in {"agent", "service"}
  /\ owner \in People \cup {Nobody}
  /\ connected \in BOOLEAN
  /\ caller \in People \cup {Nobody}
  /\ decision \in {"none", "permitted", "refused"}
  /\ stored \subseteq Answers
  /\ refusals \subseteq Answers
  /\ refusedRevokes \subseteq People
  /\ ownerChanges \in 0..2
  /\ recorded \in 0..2

OnlyTheRightfulPersonStores == \A access \in stored : access.rightful

TheRightfulPersonIsNeverRefused == \A refusal \in refusals : ~refusal.rightful

AManagerCanEndAccess == refusedRevokes \cap Managers = {}

EachOwnerChangeIsRecorded == recorded = ownerChanges
====
