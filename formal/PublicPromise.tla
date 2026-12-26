---- MODULE PublicPromise ----
CONSTANTS Texts

VARIABLES waits, promised, site
vars == <<waits, promised, site>>

Init ==
    /\ waits \in SUBSET Texts
    /\ promised = {}
    /\ site = {}

WritePage(t) ==
    /\ promised' = promised \cup {t}
    /\ UNCHANGED <<waits, site>>

CorrectPage(t) ==
    /\ promised' = promised \ {t}
    /\ UNCHANGED <<waits, site>>

MergeBranch ==
    /\ promised \subseteq waits
    /\ site' = promised
    /\ UNCHANGED <<waits, promised>>

Next ==
    \/ \E t \in Texts : WritePage(t) \/ CorrectPage(t)
    \/ MergeBranch

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ waits \subseteq Texts
    /\ promised \subseteq Texts
    /\ site \subseteq Texts

NoPagePromisesAYesThatNobodyGives == site \subseteq waits
====
