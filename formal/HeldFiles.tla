---- MODULE HeldFiles ----
EXTENDS Naturals

CONSTANTS People, Files

VARIABLES held, person, names, place, list, settled, got, goesOut

vars == <<held, person, names, place, list, settled, got, goesOut>>

States == {"none", "waits", "sent", "refused", "ended"}
Places == {"chat", "other_chat", "one_person"}

Init ==
  /\ held = "none"
  /\ person \in People
  /\ names = {}
  /\ place \in [Files -> Places]
  /\ list = "unread"
  /\ settled = {}
  /\ got = {}
  /\ goesOut = {}

OpenFiles == {f \in names : place[f] = "chat"}
SawFiles == list = "there" /\ OpenFiles \subseteq settled

Hold(files) ==
  /\ held = "none"
  /\ held' = "waits"
  /\ names' = files
  /\ UNCHANGED <<person, place, list, settled, got, goesOut>>

ChangePerson(p) ==
  /\ held \in {"none", "waits"}
  /\ p # person
  /\ person' = p
  /\ held' = IF held = "waits" THEN "ended" ELSE held
  /\ UNCHANGED <<names, place, list, settled, got, goesOut>>

End ==
  /\ held = "waits"
  /\ held' = "ended"
  /\ UNCHANGED <<person, names, place, list, settled, got, goesOut>>

ReadList ==
  /\ held = "waits"
  /\ list \in {"unread", "failed"}
  /\ list' \in {"there", "failed"}
  /\ UNCHANGED <<held, person, names, place, settled, got, goesOut>>

OpenFile(p, f) ==
  /\ held = "waits"
  /\ p = person
  /\ f \in names
  /\ place[f] = "chat"
  /\ got' = got \cup {[who |-> p, whose |-> person, file |-> f, at |-> held]}
  /\ UNCHANGED <<held, person, names, place, list, settled, goesOut>>

Settle(f) ==
  /\ list = "there"
  /\ f \in OpenFiles
  /\ settled' = settled \cup {f}
  /\ UNCHANGED <<held, person, names, place, list, got, goesOut>>

Send ==
  /\ held = "waits"
  /\ list = "failed" \/ SawFiles
  /\ held' = "sent"
  /\ goesOut' = names
  /\ UNCHANGED <<person, names, place, list, settled, got>>

SendOwnAnswer ==
  /\ held = "waits"
  /\ held' = "sent"
  /\ UNCHANGED <<person, names, place, list, settled, got, goesOut>>

Refuse ==
  /\ held = "waits"
  /\ held' = "refused"
  /\ UNCHANGED <<person, names, place, list, settled, got, goesOut>>

Rest ==
  /\ held \in {"sent", "refused", "ended"}
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ End
  \/ ReadList
  \/ Send
  \/ SendOwnAnswer
  \/ Refuse
  \/ \E files \in SUBSET Files : Hold(files)
  \/ \E p \in People : ChangePerson(p) \/ \E f \in Files : OpenFile(p, f)
  \/ \E f \in Files : Settle(f)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ held \in States
  /\ person \in People
  /\ names \subseteq Files
  /\ place \in [Files -> Places]
  /\ list \in {"unread", "there", "failed"}
  /\ settled \subseteq Files
  /\ goesOut \subseteq Files
  /\ got \subseteq [who : People, whose : People, file : Files, at : States]

OnlyItsPerson == \A one \in got : one.who = one.whose

OnlyWhileItWaits == \A one \in got : one.at = "waits"

OnlyItsOpenFiles == \A one \in got : one.file \in OpenFiles

LookComesFirst == goesOut # {} => list = "failed" \/ SawFiles
====
