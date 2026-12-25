---- MODULE AgentOwnerChange ----
EXTENDS Naturals

CONSTANTS People, Nobody, Unknown

VARIABLES owner, access, busy, checked, applied, kept, changes, last

vars == <<owner, access, busy, checked, applied, kept, changes, last>>

Makers == People \cup {Unknown}

Remaining(present, endUnknown) ==
  {maker \in access :
    /\ present # Nobody
    /\ IF maker = Unknown THEN ~endUnknown ELSE maker = present}

Receivers(before, next, caller) == ({before, next} \cap People) \ {caller}

Init ==
  /\ owner \in People \cup {Nobody}
  /\ access \in SUBSET Makers
  /\ busy = FALSE
  /\ checked = Nobody
  /\ applied = FALSE
  /\ kept = TRUE
  /\ changes = 0
  /\ last = [before |-> Nobody, next |-> Nobody, caller |-> Nobody, told |-> {}, missing |-> {}]

ApplyMigration ==
  /\ ~applied
  /\ LET next == IF owner = Nobody THEN access ELSE Remaining(owner, FALSE) IN
     /\ access' = next
     /\ kept' = ((access \cap {owner, Unknown}) \subseteq next)
  /\ applied' = TRUE
  /\ UNCHANGED <<owner, busy, checked, changes, last>>

CheckOwner(person) ==
  /\ applied
  /\ ~busy
  /\ busy' = TRUE
  /\ checked' = IF owner = person THEN person ELSE Nobody
  /\ UNCHANGED <<owner, access, applied, kept, changes, last>>

StoreAccess ==
  /\ busy
  /\ access' = IF checked = Nobody THEN access ELSE access \cup {checked}
  /\ busy' = FALSE
  /\ checked' = Nobody
  /\ UNCHANGED <<owner, applied, kept, changes, last>>

ChangeOwner(caller, next, permitted) ==
  /\ applied
  /\ ~busy
  /\ changes < 2
  /\ next # owner
  /\ LET receivers == Receivers(owner, next, caller) IN
     last' = [before |-> owner, next |-> next, caller |-> caller,
              told |-> IF permitted THEN receivers ELSE {},
              missing |-> IF permitted THEN {} ELSE receivers]
  /\ owner' = next
  /\ access' = Remaining(next, TRUE)
  /\ changes' = changes + 1
  /\ UNCHANGED <<busy, checked, applied, kept>>

Rest ==
  /\ applied
  /\ UNCHANGED vars

Next ==
  \/ ApplyMigration
  \/ \E person \in People : CheckOwner(person)
  \/ StoreAccess
  \/ \E caller \in People, next \in People \cup {Nobody}, permitted \in BOOLEAN :
       ChangeOwner(caller, next, permitted)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ owner \in People \cup {Nobody}
  /\ access \subseteq Makers
  /\ busy \in BOOLEAN
  /\ checked \in People \cup {Nobody}
  /\ applied \in BOOLEAN
  /\ kept \in BOOLEAN
  /\ changes \in 0..2
  /\ last \in [before : People \cup {Nobody}, next : People \cup {Nobody},
               caller : People \cup {Nobody}, told : SUBSET People, missing : SUBSET People]

ThePresentOwnerMadeEachAccess ==
  applied /\ owner \in People => access \subseteq {owner, Unknown}

AChangeLeavesNoUnknownAccess == changes > 0 => Unknown \notin access

AnAgentWithNoOwnerLosesEachAccess == changes > 0 /\ owner = Nobody => access = {}

TheMigrationKeepsTheAccessOfTheOwner == kept

EachOtherPersonHearsOfTheChange ==
  changes > 0 => last.told \cup last.missing = Receivers(last.before, last.next, last.caller)

AMissingMessageDoesNotStopTheChange == changes > 0 => owner = last.next
====
