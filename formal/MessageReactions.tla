---- MODULE MessageReactions ----
EXTENDS Naturals
VARIABLES head, outcome, visible, reactions, noise, accessLost, stale
vars == <<head, outcome, visible, reactions, noise, accessLost, stale>>
Tokens == {"yes", "seen"}
Init ==
    /\ head = "original"
    /\ outcome = "new"
    /\ visible = TRUE
    /\ reactions = {}
    /\ noise = {}
    /\ accessLost = FALSE
    /\ stale = FALSE

Advance ==
    /\ head # "other"
    /\ head' = "other"
    /\ UNCHANGED <<outcome, visible, reactions, noise, accessLost, stale>>

Send ==
    /\ outcome = "new"
    /\ head = "original"
    /\ outcome' \in {"sent", "held"}
    /\ stale' = (head # "original")
    /\ head' = IF outcome' = "sent" THEN "mine" ELSE head
    /\ UNCHANGED <<visible, reactions, noise, accessLost>>

Replay ==
    /\ outcome \in {"sent", "held"}
    /\ outcome' = outcome
    /\ UNCHANGED <<head, visible, reactions, noise, accessLost, stale>>

Revoke ==
    /\ visible
    /\ visible' = FALSE
    /\ UNCHANGED <<head, outcome, reactions, noise, accessLost, stale>>

React ==
    /\ visible
    /\ \E token \in Tokens : reactions' \in {reactions \cup {token}, reactions \ {token}}
    /\ accessLost' = ~visible
    /\ noise' = noise
    /\ UNCHANGED <<head, outcome, visible, stale>>

Next == Advance \/ Send \/ Replay \/ Revoke \/ React \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == head \in {"original", "mine", "other"} /\ reactions \subseteq Tokens
Fresh == ~stale
Retry == outcome \in {"new", "sent", "held"}
Silent == noise = {}
VisibleOnly == ~accessLost
====
