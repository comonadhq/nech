---- MODULE NeedsYou ----
EXTENDS Naturals, FiniteSets

CONSTANTS Items

VARIABLES state, answered, facts, listed, count, gone, shown, ready, textOpen, seen, sent, unresolved, key, storedKey, stored, blind, misled

server == <<state, answered>>
list == <<facts, listed, count, gone>>
pane == <<shown, ready, textOpen, seen>>
decision == <<sent, unresolved, key, storedKey, stored, blind, misled>>
vars == <<server, list, pane, decision>>

States == {"pending", "asked", "approved", "expired"}
People == {"approver", "requester", "nobody"}
Stored == [i \in Items |-> [state |-> state[i], answered |-> answered[i]]]

Actor(f) ==
  CASE f.state = "pending" -> "approver"
    [] f.state = "asked" /\ f.answered -> "approver"
    [] f.state = "asked" /\ ~f.answered -> "requester"
    [] f.state \in {"approved", "expired"} -> "nobody"

Rows(l, g) == {i \in Items : l[i] = "approver" /\ ~g[i]}

Init ==
  /\ state = [i \in Items |-> "pending"]
  /\ answered = [i \in Items |-> FALSE]
  /\ facts = Stored
  /\ listed = [i \in Items |-> "approver"]
  /\ count = Cardinality(Items)
  /\ gone = [i \in Items |-> FALSE]
  /\ shown = "none"
  /\ ready = FALSE
  /\ textOpen = FALSE
  /\ seen = "none"
  /\ sent = "none"
  /\ unresolved = [i \in Items |-> FALSE]
  /\ key = [i \in Items |-> 0]
  /\ storedKey = [i \in Items |-> 0]
  /\ stored = [i \in Items |-> 0]
  /\ blind = FALSE
  /\ misled = FALSE

AskQuestion(i) ==
  /\ state[i] = "pending"
  /\ state' = [state EXCEPT ![i] = "asked"]
  /\ UNCHANGED <<answered, list, pane, decision>>

AnswerQuestion(i) ==
  /\ state[i] = "asked"
  /\ answered' = [answered EXCEPT ![i] = TRUE]
  /\ UNCHANGED <<state, list, pane, decision>>

Expire(i) ==
  /\ state[i] \in {"pending", "asked"}
  /\ state' = [state EXCEPT ![i] = "expired"]
  /\ UNCHANGED <<answered, list, pane, decision>>

ReadItems ==
  /\ facts' = Stored
  /\ listed' = [i \in Items |-> Actor(Stored[i])]
  /\ gone' = [i \in Items |-> FALSE]
  /\ count' = Cardinality(Rows(listed', gone'))
  /\ UNCHANGED <<server, pane, decision>>

ShowItem(i) ==
  /\ shown # i
  /\ shown' = i
  /\ ready' = FALSE /\ textOpen' = FALSE
  /\ UNCHANGED <<seen, server, list, decision>>

OpenText ==
  /\ shown # "none"
  /\ ~textOpen
  /\ textOpen' = TRUE
  /\ ready' = FALSE
  /\ UNCHANGED <<shown, seen, server, list, decision>>

BecomeReady ==
  /\ shown # "none"
  /\ ready' = TRUE
  /\ seen' = IF textOpen THEN shown ELSE seen
  /\ UNCHANGED <<shown, textOpen, server, list, decision>>

PressApprove ==
  /\ shown # "none"
  /\ sent = "none"
  /\ ready
  /\ textOpen
  /\ key[shown] < 2
  /\ sent' = shown
  /\ key' = [key EXCEPT ![shown] = IF unresolved[shown] THEN @ ELSE @ + 1]
  /\ blind' = (blind \/ seen # shown)
  /\ UNCHANGED <<unresolved, storedKey, stored, misled, server, list, pane>>

StoreDecision ==
  /\ sent # "none"
  /\ state[sent] \in {"pending", "asked"} \/ storedKey[sent] = key[sent]
  /\ state' = [state EXCEPT ![sent] = "approved"]
  /\ stored' = [stored EXCEPT ![sent] = IF storedKey[sent] = key[sent] THEN @ ELSE @ + 1]
  /\ storedKey' = [storedKey EXCEPT ![sent] = key[sent]]
  /\ UNCHANGED <<answered, sent, unresolved, key, blind, misled, list, pane>>

ConfirmDecision ==
  /\ sent # "none"
  /\ storedKey[sent] = key[sent]
  /\ gone' = [gone EXCEPT ![sent] = TRUE]
  /\ count' = Cardinality(Rows(listed, gone'))
  /\ unresolved' = [unresolved EXCEPT ![sent] = FALSE]
  /\ sent' = "none"
  /\ UNCHANGED <<facts, listed, key, storedKey, stored, blind, misled, server, pane>>

LoseAnswer ==
  /\ sent # "none"
  /\ unresolved' = [unresolved EXCEPT ![sent] = TRUE]
  /\ sent' = "none"
  /\ UNCHANGED <<key, storedKey, stored, blind, misled, server, list, pane>>

RefuseDecision ==
  /\ sent # "none"
  /\ state[sent] \in {"approved", "expired"}
  /\ storedKey[sent] # key[sent]
  /\ misled' = (misled \/ (unresolved[sent] /\ stored[sent] = 1))
  /\ unresolved' = [unresolved EXCEPT ![sent] = FALSE]
  /\ sent' = "none"
  /\ ready' = FALSE
  /\ gone' = gone
  /\ UNCHANGED <<facts, listed, count, shown, textOpen, seen, key, storedKey, stored, blind, server>>

Next ==
  \/ \E i \in Items : AskQuestion(i) \/ AnswerQuestion(i) \/ Expire(i) \/ ShowItem(i)
  \/ ReadItems
  \/ OpenText
  \/ BecomeReady
  \/ PressApprove
  \/ StoreDecision
  \/ ConfirmDecision
  \/ LoseAnswer
  \/ RefuseDecision

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ state \in [Items -> States]
  /\ answered \in [Items -> BOOLEAN]
  /\ listed \in [Items -> People]
  /\ count \in 0..Cardinality(Items)
  /\ gone \in [Items -> BOOLEAN]
  /\ shown \in Items \cup {"none"}
  /\ ready \in BOOLEAN
  /\ textOpen \in BOOLEAN
  /\ seen \in Items \cup {"none"}
  /\ sent \in Items \cup {"none"}
  /\ unresolved \in [Items -> BOOLEAN]
  /\ key \in [Items -> 0..2]
  /\ storedKey \in [Items -> 0..2]
  /\ stored \in [Items -> 0..2]
  /\ blind \in BOOLEAN
  /\ misled \in BOOLEAN

OnlyTheActorHasTheRow ==
  \A i \in Items :
    /\ (listed[i] = "approver") <=> (facts[i].state = "pending" \/ (facts[i].state = "asked" /\ facts[i].answered))
    /\ (listed[i] = "requester") <=> (facts[i].state = "asked" /\ ~facts[i].answered)

NoBlindApproval == ~blind

OneDecisionForEachItem == \A i \in Items : stored[i] <= 1

ARetryFindsItsDecision == ~misled

ARowGoesOnlyAfterTheConfirmation == \A i \in Items : gone[i] => stored[i] = 1

TheCountIsTheNumberOfRows == count = Cardinality(Rows(listed, gone))
====
