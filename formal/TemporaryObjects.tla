---- MODULE TemporaryObjects ----
EXTENDS Naturals

CONSTANTS Roles

VARIABLES isOwner, publicHolds, recorded, isCopy, made, check, copies

vars == <<isOwner, publicHolds, recorded, isCopy, made, check, copies>>

Init ==
  /\ isOwner \in BOOLEAN
  /\ publicHolds = TRUE
  /\ recorded = FALSE
  /\ isCopy = FALSE
  /\ made = {}
  /\ check = "none"
  /\ copies = 0

RunMigration ==
  /\ ~recorded
  /\ publicHolds' = (publicHolds /\ ~isOwner)
  /\ recorded' = ~publicHolds'
  /\ check' = "none"
  /\ UNCHANGED <<isOwner, isCopy, made, copies>>

MakeObject(role) ==
  /\ publicHolds
  /\ recorded
  /\ ~isCopy
  /\ made' = made \cup {role}
  /\ UNCHANGED <<isOwner, publicHolds, recorded, isCopy, check, copies>>

CopyDatabase ==
  /\ recorded
  /\ copies < 1
  /\ publicHolds' = TRUE
  /\ isCopy' = TRUE
  /\ check' = "none"
  /\ copies' = copies + 1
  /\ UNCHANGED <<isOwner, recorded, made>>

RunLiveCheck ==
  /\ check = "none"
  /\ check' = IF publicHolds THEN "fails" ELSE "passes"
  /\ UNCHANGED <<isOwner, publicHolds, recorded, isCopy, made, copies>>

RepairCopy ==
  /\ isCopy
  /\ check = "fails"
  /\ publicHolds' = FALSE
  /\ check' = "none"
  /\ UNCHANGED <<isOwner, recorded, isCopy, made, copies>>

Rest == UNCHANGED vars

Next ==
  \/ RunMigration
  \/ \E role \in Roles : MakeObject(role)
  \/ CopyDatabase
  \/ RunLiveCheck
  \/ RepairCopy
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ isOwner \in BOOLEAN
  /\ publicHolds \in BOOLEAN
  /\ recorded \in BOOLEAN
  /\ isCopy \in BOOLEAN
  /\ made \subseteq Roles
  /\ check \in {"none", "fails", "passes"}
  /\ copies \in 0..1

RecordedMeansTaken == (recorded /\ ~isCopy) => ~publicHolds

NothingMadeAfterwards == made = {}

CheckTellsTheTruth == check = "passes" => ~publicHolds
====
