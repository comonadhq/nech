---- MODULE FileReceiver ----
EXTENDS Naturals, FiniteSets

Links == {"a link", "a second link", "a third link"}
SmallFile == "a small file"
Calls == Links \cup {SmallFile}
Slots == 2
Places == 1

VARIABLES step, slots, disk, places, isLate, bytesAfterTheEnd

vars == <<step, slots, disk, places, isLate, bytesAfterTheEnd>>

Init ==
  /\ step = [call \in Calls |-> "new"]
  /\ slots = {}
  /\ disk = {}
  /\ places = {}
  /\ isLate = FALSE
  /\ bytesAfterTheEnd = FALSE

Go(call, next) == step' = [step EXCEPT ![call] = next]

Open(link) ==
  /\ step[link] = "new"
  /\ ~isLate
  /\ Cardinality(slots) < Slots
  /\ slots' = slots \cup {link}
  /\ disk' = disk \cup {link}
  /\ places' = places
  /\ Go(link, "sends")
  /\ UNCHANGED <<isLate, bytesAfterTheEnd>>

Refuse(link) ==
  /\ step[link] = "new"
  /\ isLate \/ Cardinality(slots) = Slots
  /\ Go(link, "refused")
  /\ UNCHANGED <<slots, disk, places, isLate, bytesAfterTheEnd>>

SendPart(link) ==
  /\ step[link] = "sends"
  /\ ~isLate
  /\ bytesAfterTheEnd' = (bytesAfterTheEnd \/ isLate)
  /\ UNCHANGED <<step, slots, disk, places, isLate>>

SendLastPart(link) ==
  /\ step[link] = "sends"
  /\ ~isLate
  /\ Go(link, "is complete")
  /\ UNCHANGED <<slots, disk, places, isLate, bytesAfterTheEnd>>

End(link, answer) ==
  /\ slots' = slots \ {link}
  /\ disk' = disk \ {link}
  /\ places' = places \ {link}
  /\ Go(link, answer)
  /\ UNCHANGED <<isLate, bytesAfterTheEnd>>

BreakLine(link) ==
  /\ step[link] = "sends"
  /\ End(link, "broken")

StopLate(link) ==
  /\ step[link] = "sends"
  /\ isLate
  /\ End(link, "late")

TakePlace(call) ==
  /\ step[call] = IF call = SmallFile THEN "new" ELSE "is complete"
  /\ Cardinality(places) < Places
  /\ places' = places \cup {call}
  /\ Go(call, "works")
  /\ UNCHANGED <<slots, disk, isLate, bytesAfterTheEnd>>

GiveUp(link) ==
  /\ step[link] = "is complete"
  /\ Cardinality(places) = Places
  /\ End(link, "no place")

Store(call) ==
  /\ step[call] = "works"
  /\ End(call, "stored")

PassTheLateTime ==
  /\ ~isLate
  /\ isLate' = TRUE
  /\ UNCHANGED <<step, slots, disk, places, bytesAfterTheEnd>>

Rest ==
  /\ isLate
  /\ \A call \in Calls : step[call] \in {"refused", "stored", "broken", "late", "no place"}
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E link \in Links :
       \/ Open(link)
       \/ Refuse(link)
       \/ SendPart(link)
       \/ SendLastPart(link)
       \/ BreakLine(link)
       \/ StopLate(link)
       \/ GiveUp(link)
  \/ \E call \in Calls : TakePlace(call) \/ Store(call)
  \/ PassTheLateTime

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ SF_vars(TakePlace(SmallFile))
  /\ \A call \in Calls : WF_vars(Store(call))
  /\ \A link \in Links : WF_vars(StopLate(link))

TypeOK ==
  /\ step \in [Calls -> {"new", "refused", "sends", "is complete", "works", "stored", "broken", "late", "no place"}]
  /\ slots \subseteq Links
  /\ disk \subseteq Links
  /\ places \subseteq Calls
  /\ isLate \in BOOLEAN
  /\ bytesAfterTheEnd \in BOOLEAN

SlotsFit == Cardinality(slots) <= Slots

ASenderHoldsNoPlace == \A link \in Links : step[link] = "sends" => link \notin places

EachEndFreesTheSlot == \A link \in slots : step[link] \in {"sends", "is complete", "works"}

EachEndFreesTheDisk == \A link \in disk : step[link] \in {"sends", "is complete", "works"}

NoByteAfterTheLateTime == ~bytesAfterTheEnd

TheSmallFileIsStored == <>(step[SmallFile] = "stored")
====
