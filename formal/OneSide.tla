---- MODULE OneSide ----
EXTENDS Naturals, FiniteSets

CONSTANTS Ais, Texts, Week

VARIABLES question, age, lastWord, isPermitted, waiting, out, written

vars == <<question, age, lastWord, isPermitted, waiting, out, written>>

Init ==
  /\ question = "none"
  /\ age = 0
  /\ lastWord = "none"
  /\ isPermitted = FALSE
  /\ waiting = {}
  /\ out = {}
  /\ written = 0

Holds ==
  \/ question = "open"
  \/ question = "ended" /\ age < Week /\ (waiting # {} \/ lastWord # "yes")

Ask ==
  /\ question = "none"
  /\ question' = "open"
  /\ UNCHANGED <<age, lastWord, isPermitted, waiting, out, written>>

WriteToTheSide(ai) ==
  /\ written < Texts
  /\ written' = written + 1
  /\ IF Holds /\ ~isPermitted
     THEN waiting' = waiting \cup {[text |-> written + 1, by |-> ai]} /\ UNCHANGED out
     ELSE out' = out \cup {[text |-> written + 1, toSide |-> TRUE, didHold |-> Holds, wasAllowed |-> isPermitted]} /\ UNCHANGED waiting
  /\ UNCHANGED <<question, age, lastWord, isPermitted>>

WriteReport(ai) ==
  /\ written < Texts
  /\ written' = written + 1
  /\ out' = out \cup {[text |-> written + 1, toSide |-> FALSE, didHold |-> Holds, wasAllowed |-> isPermitted]}
  /\ UNCHANGED <<question, age, lastWord, isPermitted, waiting>>

Yes(held) ==
  /\ held \in waiting
  /\ waiting' = waiting \ {held}
  /\ out' = out \cup {[text |-> held.text, toSide |-> TRUE, didHold |-> Holds, wasAllowed |-> TRUE]}
  /\ lastWord' = "yes"
  /\ UNCHANGED <<question, age, isPermitted, written>>

No(held) ==
  /\ held \in waiting
  /\ waiting' = waiting \ {held}
  /\ lastWord' = "no"
  /\ UNCHANGED <<question, age, isPermitted, out, written>>

EndQuestion ==
  /\ question = "open"
  /\ question' = "ended"
  /\ UNCHANGED <<age, lastWord, isPermitted, waiting, out, written>>

DayPasses ==
  /\ question = "ended"
  /\ age < Week
  /\ age' = age + 1
  /\ UNCHANGED <<question, lastWord, isPermitted, waiting, out, written>>

ChangePermission ==
  /\ isPermitted' = ~isPermitted
  /\ UNCHANGED <<question, age, lastWord, waiting, out, written>>

Next ==
  \/ Ask
  \/ EndQuestion
  \/ DayPasses
  \/ ChangePermission
  \/ \E ai \in Ais : WriteToTheSide(ai) \/ WriteReport(ai)
  \/ \E held \in waiting : Yes(held) \/ No(held)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ question \in {"none", "open", "ended"}
  /\ age \in 0..Week
  /\ lastWord \in {"none", "yes", "no"}
  /\ isPermitted \in BOOLEAN
  /\ written \in 0..Texts
  /\ \A held \in waiting : held.by \in Ais /\ held.text \in 1..Texts

EachTextToTheSideHasAYes ==
  \A one \in out : one.toSide /\ one.didHold => one.wasAllowed

AReportNeverWaits ==
  \A held \in waiting : \A one \in out : one.text # held.text

NoTextIsLost ==
  Cardinality(out) + Cardinality(waiting) <= written

AfterANoTheQuestionHolds ==
  question = "ended" /\ age < Week /\ lastWord = "no" => Holds

AYesEndsTheHold ==
  question = "ended" /\ lastWord = "yes" /\ waiting = {} => ~Holds
====
