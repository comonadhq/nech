---- MODULE KnownParameterTypes ----
EXTENDS Naturals

VARIABLES release, column, removedIn, list, names, step, result, sends, usedList

schema == <<release, column, removedIn>>
vars == <<schema, list, names, step, result, sends, usedList>>

Target == IF names = "moved" THEN "other" ELSE column

Init ==
  /\ release = 1
  /\ column = "old"
  /\ removedIn = 0
  /\ list = "none"
  /\ names = "fixed"
  /\ step = "idle"
  /\ result = "none"
  /\ sends = 0
  /\ usedList = FALSE

BeginCall ==
  /\ step = "idle"
  /\ names' \in {"fixed", "moved"}
  /\ step' = "call"
  /\ result' = "none"
  /\ sends' = 0
  /\ usedList' = FALSE
  /\ UNCHANGED <<schema, list>>

SendKnown ==
  /\ step = "call"
  /\ names = "fixed"
  /\ list # "none"
  /\ sends' = sends + 1
  /\ usedList' = TRUE
  /\ result' = IF Target = "gone" THEN "error" ELSE IF list = Target THEN "right" ELSE "wrong"
  /\ list' = IF result' = "right" THEN list ELSE "none"
  /\ step' = "idle"
  /\ UNCHANGED <<schema, names>>

AskServer ==
  /\ step = "call"
  /\ names = "moved" \/ list = "none"
  /\ sends' = sends + 1
  /\ usedList' = FALSE
  /\ result' = IF Target = "gone" THEN "error" ELSE "right"
  /\ list' = IF names = "fixed" /\ Target # "gone" THEN Target ELSE list
  /\ step' = "idle"
  /\ UNCHANGED <<schema, names>>

RemoveColumn ==
  /\ column = "old"
  /\ column' = "gone"
  /\ removedIn' = release
  /\ UNCHANGED <<release, list, names, step, result, sends, usedList>>

AddColumnWithNewType ==
  /\ column = "gone"
  /\ removedIn < release
  /\ column' = "new"
  /\ UNCHANGED <<release, removedIn, list, names, step, result, sends, usedList>>

StartNextRelease ==
  /\ step = "idle"
  /\ release < 4
  /\ release' = release + 1
  /\ list' = "none"
  /\ UNCHANGED <<column, removedIn, names, step, result, sends, usedList>>

Next ==
  \/ BeginCall
  \/ SendKnown
  \/ AskServer
  \/ RemoveColumn
  \/ AddColumnWithNewType
  \/ StartNextRelease

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ release \in 1..4
  /\ column \in {"old", "gone", "new"}
  /\ removedIn \in 0..4
  /\ list \in {"none", "old", "new", "other"}
  /\ names \in {"fixed", "moved"}
  /\ step \in {"idle", "call"}
  /\ result \in {"none", "right", "error", "wrong"}
  /\ sends \in 0..2
  /\ usedList \in BOOLEAN

NoValueIsWrong == result # "wrong"

AnErrorEmptiesTheList == step = "idle" /\ usedList /\ result = "error" => list = "none"

OneSendForEachCall == sends <= 1

MovedNamesTeachNothing == list # "other"
====
