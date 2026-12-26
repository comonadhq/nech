---- MODULE PendingMessage ----
EXTENDS Naturals, FiniteSets

CONSTANTS Guests, Texts

VARIABLES readers, permitted, waiting, newer, seen, refused, delivered

vars == <<readers, permitted, waiting, newer, seen, refused, delivered>>

Init ==
  /\ readers \in {{guest} : guest \in Guests}
  /\ permitted = {}
  /\ waiting = {}
  /\ newer = FALSE
  /\ seen = {}
  /\ refused = {}
  /\ delivered = {}

Out(text, by, covered) ==
  delivered' = delivered \cup {[text |-> text, by |-> by, to |-> readers, covered |-> covered, refusedThen |-> refused]}

Say(text) ==
  /\ text \notin refused
  /\ IF readers \subseteq permitted
     THEN /\ Out(text, "ai", permitted)
          /\ UNCHANGED <<waiting, newer>>
     ELSE /\ waiting' = IF waiting = {} THEN {text} ELSE waiting
          /\ newer' = (waiting # {} /\ (newer \/ text \notin waiting))
          /\ UNCHANGED delivered
  /\ UNCHANGED <<readers, permitted, seen, refused>>

Look ==
  /\ waiting # {}
  /\ seen' = readers
  /\ UNCHANGED <<readers, permitted, waiting, newer, refused, delivered>>

Join(guest) ==
  /\ guest \notin readers
  /\ readers' = readers \cup {guest}
  /\ UNCHANGED <<permitted, waiting, newer, seen, refused, delivered>>

Yes(always) ==
  /\ waiting # {}
  /\ seen = readers
  /\ \E text \in waiting : Out(text, "person", seen)
  /\ permitted' = IF always THEN permitted \cup readers ELSE permitted
  /\ waiting' = {}
  /\ newer' = FALSE
  /\ seen' = {}
  /\ UNCHANGED <<readers, refused>>

No ==
  /\ waiting # {}
  /\ refused' = refused \cup waiting
  /\ waiting' = {}
  /\ newer' = FALSE
  /\ seen' = {}
  /\ UNCHANGED <<readers, permitted, delivered>>

TimeEnds ==
  /\ waiting # {}
  /\ waiting' = {}
  /\ newer' = FALSE
  /\ seen' = {}
  /\ UNCHANGED <<readers, permitted, refused, delivered>>

NothingIsLeft ==
  /\ Texts \subseteq refused
  /\ Guests \subseteq readers
  /\ UNCHANGED vars

Next ==
  \/ \E text \in Texts : Say(text)
  \/ Look
  \/ \E guest \in Guests : Join(guest)
  \/ \E always \in BOOLEAN : Yes(always)
  \/ No
  \/ TimeEnds
  \/ NothingIsLeft

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ readers \subseteq Guests
  /\ permitted \subseteq Guests
  /\ waiting \subseteq Texts
  /\ newer \in BOOLEAN
  /\ seen \subseteq Guests
  /\ refused \subseteq Texts

NoReplyBeforeAYes == \A message \in delivered : message.to \subseteq message.covered

OneTextWaits == Cardinality(waiting) <= 1

ARefusedTextDoesNotWait == waiting \cap refused = {}

ANewerTextIsVisible == newer => waiting # {}

ARefusedTextStaysOut ==
  \A message \in delivered : message.text \notin message.refusedThen
====
