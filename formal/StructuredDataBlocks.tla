---- MODULE StructuredDataBlocks ----
EXTENDS Naturals
VARIABLES stage, size, depth, entries, count, total, review, shown, live, history, scheduled
vars == <<stage,size,depth,entries,count,total,review,shown,live,history,scheduled>>
facts == <<size,depth,entries,count,total,review>>
Init ==
    /\ stage = "input"
    /\ size \in {16384,16385} /\ depth \in {6,7}
    /\ entries \in {0,1,200,201} /\ count \in {1,8,9} /\ total \in {64,65}
    /\ review \in BOOLEAN /\ scheduled \in BOOLEAN
    /\ shown = 0 /\ live = 0 /\ history = 0
Submit ==
    /\ stage = "input"
    /\ size <= 16384 /\ depth <= 6 /\ entries > 0 /\ entries <= 200
    /\ count <= 8 /\ total <= 64
    /\ stage' = IF review THEN "held" ELSE "sent"
    /\ shown' = IF review THEN count ELSE 0
    /\ live' = IF review THEN 0 ELSE count
    /\ UNCHANGED <<facts,history,scheduled>>
Approve ==
    /\ stage = "held" /\ shown = count
    /\ live' = shown /\ stage' = "sent"
    /\ UNCHANGED <<facts,shown,history,scheduled>>
Edit ==
    /\ stage = "sent" /\ history' = live /\ stage' = "edited"
    /\ UNCHANGED <<facts,shown,live,scheduled>>
Redact ==
    /\ stage \in {"sent","edited"}
    /\ live' = 0 /\ history' = 0 /\ scheduled' = FALSE
    /\ shown' = 0 /\ stage' = "removed"
    /\ UNCHANGED facts
Next == Submit \/ Approve \/ Edit \/ Redact \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
Bounded == stage # "input" => size < 16385 /\ depth < 7 /\ entries \in 1..200 /\ count < 9 /\ total < 65
Transparent == /\ (stage = "held" => shown = count /\ live = 0)
               /\ (review /\ live > 0 => live = shown)
Removed == stage = "removed" => live = 0 /\ history = 0 /\ ~scheduled /\ shown = 0
====
