---- MODULE AiTopics ----
EXTENDS Naturals

CONSTANTS MaxRevision

VARIABLES answer, saved, revision, draft, seen, lastSave, pressed, typed

vars == <<answer, saved, revision, draft, seen, lastSave, pressed, typed>>

Callers == {"person_of_ai", "admin", "other_member", "program", "guest"}
Writers == {"person_of_ai", "admin"}
Texts == {"none", "proposed", "corrected"}
NoSave == [caller |-> "none", expected |-> 0, before |-> 0, changed |-> FALSE]

Init ==
  /\ answer = "none"
  /\ saved = "none"
  /\ revision = 0
  /\ draft = "none"
  /\ seen = 0
  /\ lastSave = NoSave
  /\ pressed = "none"
  /\ typed = FALSE

Answer ==
  /\ answer' = "proposed"
  /\ UNCHANGED <<saved, revision, draft, seen, lastSave, pressed, typed>>

OpenForm ==
  /\ saved # "none" \/ answer # "none"
  /\ draft' = IF typed THEN draft ELSE IF saved # "none" THEN saved ELSE answer
  /\ seen' = IF typed THEN seen ELSE revision
  /\ UNCHANGED <<answer, saved, revision, lastSave, pressed, typed>>

LeaveForm ==
  /\ draft' = IF typed THEN draft ELSE "none"
  /\ UNCHANGED <<answer, saved, revision, seen, lastSave, pressed, typed>>

CloseWithoutSaving ==
  /\ draft' = "none"
  /\ typed' = FALSE
  /\ UNCHANGED <<answer, saved, revision, seen, lastSave, pressed>>

SeeTheNewerText ==
  /\ draft # "none"
  /\ seen' = revision
  /\ UNCHANGED <<answer, saved, revision, draft, lastSave, pressed, typed>>

Correct ==
  /\ draft # "none"
  /\ draft' = "corrected"
  /\ typed' = TRUE
  /\ UNCHANGED <<answer, saved, revision, seen, lastSave, pressed>>

Save(caller) ==
  /\ draft # "none"
  /\ revision < MaxRevision
  /\ LET allowed == caller \in Writers /\ seen = revision
         changes == allowed /\ saved # draft
     IN
       /\ saved' = IF changes THEN draft ELSE saved
       /\ pressed' = IF changes THEN draft ELSE pressed
       /\ revision' = IF changes THEN revision + 1 ELSE revision
       /\ typed' = IF allowed THEN FALSE ELSE typed
       /\ lastSave' = [caller |-> caller, expected |-> seen, before |-> revision, changed |-> changes]
  /\ UNCHANGED <<answer, draft, seen>>

Next ==
  \/ Answer
  \/ OpenForm
  \/ LeaveForm
  \/ CloseWithoutSaving
  \/ SeeTheNewerText
  \/ Correct
  \/ \E caller \in Callers : Save(caller)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ answer \in {"none", "proposed"}
  /\ saved \in Texts
  /\ revision \in 0..MaxRevision
  /\ draft \in Texts
  /\ seen \in 0..MaxRevision
  /\ pressed \in Texts
  /\ typed \in BOOLEAN

OnlyItsPersonOrAnAdminSaves == lastSave.changed => lastSave.caller \in Writers

NoSaveOverANewerText == lastSave.changed => lastSave.expected = lastSave.before

NoTextBeforeASave == revision = 0 => saved = "none"

OnlyASaveChangesTheText == saved = pressed

TypedTextStays == typed => draft = "corrected"
====
