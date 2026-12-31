---- MODULE InboxWait ----
EXTENDS Naturals, Sequences

VARIABLES log, filtered, start, cursor, returned, phase, dirty, seen
vars == <<log, filtered, start, cursor, returned, phase, dirty, seen>>
Kinds == {"self", "other", "reply"}
Matches(i) == log[i] = "reply" \/ (~filtered /\ log[i] = "other")
Eligible == {i \in (start+1)..seen : Matches(i)}

Init ==
    /\ log \in {<<>>, <<"reply">>}
    /\ filtered \in BOOLEAN
    /\ start \in {0, Len(log)}
    /\ cursor = start
    /\ returned = 0
    /\ phase = "reading"
    /\ dirty = FALSE
    /\ seen = Len(log)

Notify(k) ==
    /\ Len(log) < 3
    /\ phase # "done"
    /\ log' = Append(log, k)
    /\ dirty' = TRUE
    /\ UNCHANGED <<filtered, start, cursor, returned, phase, seen>>

Check ==
    /\ phase = "reading"
    /\ IF Eligible = {}
       THEN /\ returned' = 0
            /\ cursor' = start
            /\ phase' = "idle"
       ELSE /\ returned' = CHOOSE i \in Eligible : \A j \in Eligible : i <= j
            /\ cursor' = returned'
            /\ phase' = "done"
    /\ UNCHANGED <<log, filtered, start, dirty, seen>>

ReadAgain ==
    /\ phase = "idle"
    /\ dirty
    /\ phase' = "reading"
    /\ seen' = Len(log)
    /\ dirty' = FALSE
    /\ UNCHANGED <<log, filtered, start, cursor, returned>>

Finish ==
    /\ phase \in {"idle", "done"}
    /\ phase' = "done"
    /\ UNCHANGED <<log, filtered, start, cursor, returned, dirty, seen>>

Next == (\E k \in Kinds : Notify(k)) \/ Check \/ ReadAgain \/ Finish
Spec == Init /\ [][Next]_vars

TypeOK == /\ log \in Seq(Kinds) /\ seen \in start..Len(log)
          /\ cursor \in 0..Len(log) /\ returned \in 0..Len(log)
          /\ phase \in {"reading", "idle", "done"} /\ dirty \in BOOLEAN
MatchingOnly == returned = 0 \/ returned \in Eligible
SafeCursor == cursor = IF returned = 0 THEN start ELSE returned
NoticeKept == phase = "idle" /\ seen < Len(log) => dirty
====
