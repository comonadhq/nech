---- MODULE SecondRead ----
EXTENDS Naturals

CONSTANT MaxNumber

Numbers == 0..MaxNumber

VARIABLES phase, field, last, sent, stored, running

vars == <<phase, field, last, sent, stored, running>>

Init ==
  /\ phase = "open"
  /\ field = 0
  /\ last = 0
  /\ sent = 0
  /\ stored = 0
  /\ running = 0

Type ==
  /\ phase = "open"
  /\ last < MaxNumber
  /\ last' = last + 1
  /\ field' = last + 1
  /\ UNCHANGED <<phase, sent, stored, running>>

Save ==
  /\ phase = "open"
  /\ field # stored
  /\ phase' = "sending"
  /\ sent' = field
  /\ running' = running + 1
  /\ UNCHANGED <<field, last, stored>>

Confirm ==
  /\ phase = "sending"
  /\ phase' = "open"
  /\ stored' = sent
  /\ field' = sent
  /\ running' = running - 1
  /\ UNCHANGED <<last, sent>>

LoseAnswer ==
  /\ phase = "sending"
  /\ phase' = "reading"
  /\ stored' \in {stored, sent}
  /\ UNCHANGED <<field, last, sent, running>>

SecondReadEnds ==
  /\ phase = "reading"
  /\ phase' = "open"
  /\ field' = IF stored = sent THEN stored ELSE field
  /\ running' = running - 1
  /\ UNCHANGED <<last, sent, stored>>

SecondReadFails ==
  /\ phase = "reading"
  /\ phase' = "open"
  /\ field' = field
  /\ running' = running - 1
  /\ UNCHANGED <<last, sent, stored>>

Rest ==
  /\ phase = "open"
  /\ last = MaxNumber
  /\ UNCHANGED vars

Next ==
  \/ Type \/ Save \/ Confirm \/ LoseAnswer
  \/ SecondReadEnds \/ SecondReadFails \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ phase \in {"open", "sending", "reading"}
  /\ {field, last, sent, stored} \subseteq Numbers
  /\ running \in 0..2

TheNewestNumberStays == field = last

OneActionAtATime == running <= 1
====
