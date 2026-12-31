---- MODULE McpEventFilters ----
VARIABLES filter, kind, target, access, phase
vars == <<filter, kind, target, access, phase>>
Filters == {"all", "roots", "thread"}
Kinds == {"root", "reply", "otherRoot", "otherReply", "question", "held", "answer", "decision"}
Matches == CASE filter = "roots" -> kind \in {"root", "otherRoot"}
             [] filter = "thread" -> kind \in {"root", "reply"}
             [] OTHER -> TRUE
Init ==
    /\ filter \in Filters
    /\ kind \in Kinds
    /\ target \in BOOLEAN
    /\ access \in BOOLEAN
    /\ phase = "posted"

Expand ==
    /\ phase = "posted"
    /\ access
    /\ Matches
    /\ target
    /\ kind # "held"
    /\ phase' = "queued"
    /\ UNCHANGED <<filter, kind, target, access>>

Revoke ==
    /\ phase # "claimed"
    /\ access' = FALSE
    /\ UNCHANGED <<filter, kind, target, phase>>

Claim ==
    /\ phase = "queued"
    /\ access
    /\ phase' = "claimed"
    /\ UNCHANGED <<filter, kind, target, access>>

Next == Expand \/ Revoke \/ Claim \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == phase \in {"posted", "queued", "claimed"} /\ access \in BOOLEAN
ThreadOnly == phase # "posted" => Matches
PublishedOnly == phase # "posted" => target /\ kind # "held"
AccessAtClaim == phase = "claimed" => access
====
