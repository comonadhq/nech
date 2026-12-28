---- MODULE LibraryPicture ----
EXTENDS Naturals

Reads == {1, 2}
States == {"clean", "checking", "refused", "revoked", "denied", "noSize", "oldVersion"}

VARIABLES result, current, pending, previous, accepted, box, small, large
vars == <<result, current, pending, previous, accepted, box, small, large>>

Init ==
  /\ result \in [Reads -> States]
  /\ current = 1 /\ pending = {1}
  /\ previous = 0 /\ accepted = 0
  /\ box = 0 /\ small = 0 /\ large = 0

Refresh ==
  /\ current = 1
  /\ current' = 2 /\ pending' = pending \cup {2}
  /\ previous' = accepted
  /\ UNCHANGED <<result, accepted, box, small, large>>

Complete(r) ==
  /\ r \in pending
  /\ pending' = pending \ {r}
  /\ IF r = current THEN
       /\ accepted' = r
       /\ box' = IF result[r] \in {"clean", "checking"} THEN r ELSE 0
       /\ small' = IF result[r] = "clean" THEN r ELSE 0
       /\ large' = 0
     ELSE UNCHANGED <<accepted, box, small, large>>
  /\ UNCHANGED <<result, current, previous>>

Open ==
  /\ small # 0 /\ large = 0
  /\ large' = small
  /\ UNCHANGED <<result, current, pending, previous, accepted, box, small>>

Close ==
  /\ large # 0
  /\ large' = 0
  /\ UNCHANGED <<result, current, pending, previous, accepted, box, small>>

Read == \E r \in Reads : Complete(r)
Next == Refresh \/ Read \/ Open \/ Close \/ (pending = {} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Read)

CurrentRead == accepted = (IF current \in pending THEN previous ELSE current)
ReserveSpace ==
  IF accepted # 0 /\ result[accepted] \in {"clean", "checking"}
  THEN box = accepted ELSE box = 0
CleanPicture ==
  IF accepted # 0 /\ result[accepted] = "clean"
  THEN small = accepted ELSE small = 0
SameVersion == large = 0 \/ (large = small /\ large = box)
Finish == <>[](pending = {})
====
