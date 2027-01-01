---- MODULE ThreadLabels ----
EXTENDS Naturals, FiniteSets

Writers == {"Alice", "Bob"}
Initial == {"absent", "pending"}
VARIABLES observed, value, waiting, winners, visible, disclosed, unauthorized, noise
vars == <<observed, value, waiting, winners, visible, disclosed, unauthorized, noise>>

Init ==
    /\ observed \in Initial
    /\ value = observed
    /\ waiting = Writers
    /\ winners = {}
    /\ visible = Writers
    /\ disclosed = FALSE
    /\ unauthorized = FALSE
    /\ noise = {}

Revoke(p) ==
    /\ p \in visible
    /\ visible' = visible \ {p}
    /\ UNCHANGED <<observed, value, waiting, winners, disclosed, unauthorized, noise>>

Claim(p) ==
    /\ p \in waiting
    /\ p \in visible
    /\ value = observed
    /\ value' \in IF observed = "absent" THEN {p} ELSE {p, "absent"}
    /\ winners' = winners \cup {p}
    /\ waiting' = waiting \ {p}
    /\ unauthorized' = (p \notin visible)
    /\ noise' = noise
    /\ UNCHANGED <<observed, visible, disclosed>>

Refuse(p) ==
    /\ p \in waiting
    /\ (value # observed \/ p \notin visible)
    /\ waiting' = waiting \ {p}
    /\ UNCHANGED <<observed, value, winners, visible, disclosed, unauthorized, noise>>

Read(p) ==
    /\ visible \cap {p} = {p}
    /\ value # "absent"
    /\ disclosed' = (p \notin visible)
    /\ UNCHANGED <<observed, value, waiting, winners, visible, unauthorized, noise>>

Next == (\E p \in Writers : Claim(p) \/ Refuse(p) \/ Revoke(p) \/ Read(p)) \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == observed \in Initial /\ value \in (Initial \cup Writers)
          /\ waiting \subseteq Writers /\ winners \subseteq Writers /\ visible \subseteq Writers
SingleWinner == Cardinality(winners) <= 1
Silent == noise = {}
VisibleOnly == ~disclosed /\ ~unauthorized
====
