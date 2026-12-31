---- MODULE ChannelGrouping ----
EXTENDS Naturals, Sequences

Paths == {<<"ops">>, <<"ops","billing">>, <<"ops","billing","paid">>, <<"ops-legacy">>}
Rooms == Paths \cup {<<>>}
Normalize(p) == IF p[Len(p)] = "/" THEN SubSeq(p,1,Len(p)-1) ELSE p
Matches(g,p) == LET n == Normalize(p) IN
    /\ Len(n) <= Len(g)
    /\ SubSeq(g,1,Len(n)) = n

VARIABLES prefix, joined, token, visible, read
facts == <<prefix,joined,token>>
vars == <<facts,visible,read>>
Init ==
    /\ prefix \in Paths \cup {Append(p,"/") : p \in Paths}
    /\ joined \in SUBSET Rooms
    /\ token \in SUBSET Rooms
    /\ visible = {}
    /\ read = FALSE
Filter ==
    /\ ~read
    /\ visible' = {g \in joined \cap token : Matches(g,prefix)}
    /\ read' = TRUE
    /\ UNCHANGED facts
Next == Filter \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

PrefixLaws ==
    /\ \A p \in Paths : Matches(p,p)
    /\ \A p,g \in Paths : Matches(g,p) = Matches(g,Append(p,"/"))
    /\ \A p,q,g \in Paths : Matches(g,q) /\ Matches(q,p) => Matches(g,p)
    /\ read => \A g \in joined \cap token : Matches(g,prefix) => g \in visible
WholeNames ==
    /\ <<>> \notin visible
    /\ Normalize(prefix) = <<"ops">> => <<"ops-legacy">> \notin visible
    /\ \A g \in visible : Matches(g,prefix)
Sandbox ==
    /\ visible \subseteq joined
    /\ visible \subseteq token
    /\ \A smaller \in SUBSET token :
        read => {g \in joined \cap smaller : Matches(g,prefix)} \subseteq visible
====
