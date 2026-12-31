---- MODULE ScheduledMessages ----
EXTENDS Naturals

VARIABLES status, due, allowed, review, posts, stopped, unauthorized, bypass, leaked
vars == <<status, due, allowed, review, posts, stopped, unauthorized, bypass, leaked>>

Init ==
    /\ status = "pending"
    /\ due = FALSE
    /\ allowed = TRUE
    /\ review = FALSE
    /\ posts = 0
    /\ stopped = FALSE
    /\ unauthorized = FALSE
    /\ bypass = FALSE
    /\ leaked = FALSE

Change ==
    /\ due' \in {due, TRUE}
    /\ allowed' \in BOOLEAN
    /\ review' \in BOOLEAN
    /\ UNCHANGED <<status, posts, stopped, unauthorized, bypass, leaked>>

Read(who) ==
    /\ who \in {"sender", "owner"}
    /\ leaked' = (who = "other")
    /\ UNCHANGED <<status, due, allowed, review, posts, stopped, unauthorized, bypass>>

Cancel(who) ==
    /\ who \in {"sender", "owner"}
    /\ status = "pending"
    /\ status' = "cancelled"
    /\ stopped' = TRUE
    /\ UNCHANGED <<due, allowed, review, posts, unauthorized, bypass, leaked>>

Sweep ==
    /\ due
    /\ status = "pending"
    /\ status' = IF ~allowed THEN "failed" ELSE IF review THEN "held" ELSE "sent"
    /\ posts' = IF status' = "sent" THEN posts + 1 ELSE posts
    /\ unauthorized' = (~allowed /\ status' \in {"sent", "held"})
    /\ bypass' = (review /\ status' = "sent")
    /\ UNCHANGED <<due, allowed, review, stopped, leaked>>

Next == Change \/ Sweep \/ (\E who \in {"sender","owner","other"} : Read(who) \/ Cancel(who))
Spec == Init /\ [][Next]_vars
TypeOK == status \in {"pending","sent","cancelled","failed","held"} /\ posts \in Nat
Once == posts <= 1
Exclusion == stopped => (status = "cancelled" /\ posts = 0)
Authority == ~unauthorized
Governance == ~bypass
Privacy == ~leaked
====
