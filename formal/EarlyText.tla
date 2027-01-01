---- MODULE EarlyText ----
EXTENDS Naturals

Texts == {"", "first", "second"}

VARIABLES phase, wrote, field, kept, sent

vars == <<phase, wrote, field, kept, sent>>

Init ==
  /\ phase = "early"
  /\ wrote = ""
  /\ field = ""
  /\ kept = ""
  /\ sent = "nothing"

TypeEarly(text) ==
  /\ phase = "early"
  /\ wrote' = text
  /\ field' = text
  /\ UNCHANGED <<phase, kept, sent>>

GetReady ==
  /\ phase = "early"
  /\ phase' = "ready"
  /\ kept' = field
  /\ UNCHANGED <<wrote, field, sent>>

TypeReady(text) ==
  /\ phase = "ready"
  /\ wrote' = text
  /\ field' = text
  /\ kept' = text
  /\ UNCHANGED <<phase, sent>>

DrawAgain ==
  /\ phase = "ready"
  /\ field' = kept
  /\ UNCHANGED <<phase, wrote, kept, sent>>

Send ==
  /\ phase = "ready"
  /\ sent' = kept
  /\ UNCHANGED <<phase, wrote, field, kept>>

Next ==
  \/ \E text \in Texts : TypeEarly(text) \/ TypeReady(text)
  \/ GetReady
  \/ DrawAgain
  \/ Send

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ phase \in {"early", "ready"}
  /\ wrote \in Texts
  /\ field \in Texts
  /\ kept \in Texts
  /\ sent \in Texts \cup {"nothing"}

TheFieldHasTheText == field = wrote

ThePageKnowsTheText == phase = "ready" => kept = wrote
====
