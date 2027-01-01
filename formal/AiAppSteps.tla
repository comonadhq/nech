---- MODULE AiAppSteps ----
EXTENDS Naturals

CONSTANTS Connecting, Stopped, MaxChecks

VARIABLES chosen, steps, otherWay, asker, answered, shown, posts, checks
vars == <<chosen, steps, otherWay, asker, answered, shown, posts, checks>>
window == <<chosen, steps, otherWay>>
timer == <<asker, answered, shown, posts, checks>>

Apps == Connecting \cup Stopped
Askers == {"nobody", "own", "own_where_others_read", "other"}

Init ==
    /\ chosen = "none"
    /\ steps = "none"
    /\ otherWay = "none"
    /\ asker = "nobody"
    /\ answered = "nobody"
    /\ shown = "nobody"
    /\ posts = 0
    /\ checks = 0

Choose(app) ==
    /\ chosen = "none"
    /\ chosen' = app
    /\ steps' = IF app \in Connecting THEN app ELSE "none"
    /\ otherWay' = IF app \in Stopped THEN app ELSE "none"
    /\ UNCHANGED timer

ChooseAgain ==
    /\ chosen # "none"
    /\ chosen' = "none"
    /\ steps' = "none"
    /\ otherWay' = "none"
    /\ UNCHANGED timer

Ask(who) ==
    /\ asker = "nobody"
    /\ asker' = who
    /\ UNCHANGED <<window, answered, shown, posts, checks>>

Check ==
    /\ checks < MaxChecks
    /\ checks' = checks + 1
    /\ answered' = IF asker = "own" THEN asker ELSE "nobody"
    /\ shown' = IF asker \in {"other", "own_where_others_read"} THEN asker ELSE "nobody"
    /\ posts' = IF asker = "own" THEN 1 ELSE 0
    /\ asker' = IF asker = "own" THEN "nobody" ELSE asker
    /\ UNCHANGED window

Next ==
    \/ \E app \in Apps : Choose(app)
    \/ ChooseAgain
    \/ \E who \in Askers \ {"nobody"} : Ask(who)
    \/ Check
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ chosen \in Apps \cup {"none"}
    /\ steps \in Apps \cup {"none"}
    /\ otherWay \in Apps \cup {"none"}
    /\ asker \in Askers
    /\ answered \in Askers
    /\ shown \in Askers
    /\ posts \in 0..1
    /\ checks \in 0..MaxChecks
OnlyTheStepsOfTheChosenApp == steps # "none" => steps = chosen
AnAppThatStopsNamesADifferentWay ==
    chosen \in Stopped => steps = "none" /\ otherWay = chosen
TheTimerAnswersOnlyTheOwnAis == answered \in {"nobody", "own"}
NothingNewPostsNothing == posts > 0 => answered # "nobody"
====
