---- MODULE GuestFiles ----
EXTENDS Naturals

CONSTANTS Texts, LastVersion

VARIABLES window, maker, text, has, shared, got

vars == <<window, maker, text, has, shared, got>>

Versions == 1..LastVersion
Nobody == "nobody"

Init ==
  /\ window \in BOOLEAN
  /\ maker = [v \in Versions |-> Nobody]
  /\ text = [t \in Texts |-> "none"]
  /\ has = [t \in Texts |-> {}]
  /\ shared = {}
  /\ got = {}

Stored == {v \in Versions : maker[v] # Nobody}
OfAi == {v \in Versions : maker[v] = "ai"}

Shown ==
  IF window
  THEN {v \in Stored : maker[v] = "person" \/ \E t \in Texts : text[t] = "sent" /\ v \in has[t]}
  ELSE {}

Newest(set) == CHOOSE v \in set : \A other \in set : other <= v

Store(v, who) ==
  /\ maker[v] = Nobody
  /\ \A earlier \in 1..(v - 1) : maker[earlier] # Nobody
  /\ maker' = [maker EXCEPT ![v] = who]
  /\ UNCHANGED <<window, text, has, shared, got>>

Hold(t, v) ==
  /\ text[t] = "none"
  /\ v \in Stored
  /\ text' = [text EXCEPT ![t] = "held"]
  /\ has' = [has EXCEPT ![t] = {v}]
  /\ UNCHANGED <<window, maker, shared, got>>

Send(t, v) ==
  /\ text[t] = "none"
  /\ v \in Stored
  /\ text' = [text EXCEPT ![t] = "sent"]
  /\ has' = [has EXCEPT ![t] = {v}]
  /\ shared' = shared \cup {v}
  /\ UNCHANGED <<window, maker, got>>

SayYes(t) ==
  /\ text[t] = "held"
  /\ text' = [text EXCEPT ![t] = "sent"]
  /\ shared' = shared \cup has[t]
  /\ UNCHANGED <<window, maker, has, got>>

SayNo(t) ==
  /\ text[t] = "held"
  /\ text' = [text EXCEPT ![t] = "refused"]
  /\ UNCHANGED <<window, maker, has, shared, got>>

Delete(t) ==
  /\ text[t] = "sent"
  /\ text' = [text EXCEPT ![t] = "deleted"]
  /\ UNCHANGED <<window, maker, has, shared, got>>

ReadNewest ==
  /\ Shown # {}
  /\ got' = got \cup {Newest(Shown)}
  /\ UNCHANGED <<window, maker, text, has, shared>>

ReadNamed(v) ==
  /\ v \in Shown
  /\ got' = got \cup {v}
  /\ UNCHANGED <<window, maker, text, has, shared>>

Rest ==
  /\ \A t \in Texts : text[t] \in {"refused", "deleted"}
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ ReadNewest
  \/ \E v \in Versions : ReadNamed(v) \/ \E who \in {"ai", "person"} : Store(v, who)
  \/ \E t \in Texts : SayYes(t) \/ SayNo(t) \/ Delete(t) \/ \E v \in Versions : Hold(t, v) \/ Send(t, v)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ window \in BOOLEAN
  /\ maker \in [Versions -> {Nobody, "ai", "person"}]
  /\ text \in [Texts -> {"none", "held", "sent", "refused", "deleted"}]
  /\ has \in [Texts -> SUBSET Versions]
  /\ shared \subseteq Versions
  /\ got \subseteq Versions

VersionOfAiNeedsText == got \cap OfAi \subseteq shared

NothingOutsideWindow == ~window => got = {}

VersionOfPersonStays == window => {v \in Stored : maker[v] = "person"} \subseteq Shown
====
