---- MODULE McpNinthAi ----
EXTENDS Naturals, FiniteSets

Limit == 2
Ais == {"a", "b", "c", "other"}
Principal(ai) == IF ai = "other" THEN "other" ELSE "person"

VARIABLES state, stream

vars == <<state, stream>>

Holders(principal) ==
  {ai \in Ais : Principal(ai) = principal /\ state[ai] = "session"}

Init ==
  /\ state = [ai \in Ais |-> "away"]
  /\ stream = [ai \in Ais |-> FALSE]

ConnectToFreePlace(ai) ==
  /\ state[ai] = "away"
  /\ Cardinality(Holders(Principal(ai))) < Limit
  /\ state' = [state EXCEPT ![ai] = "session"]
  /\ UNCHANGED stream

ConnectInPlaceOf(ai, old) ==
  /\ state[ai] = "away"
  /\ Cardinality(Holders(Principal(ai))) >= Limit
  /\ old \in Holders(Principal(ai))
  /\ ~stream[old]
  /\ state' = [state EXCEPT ![ai] = "session", ![old] = "away"]
  /\ UNCHANGED stream

ConnectWithNoPlace(ai) ==
  /\ state[ai] = "away"
  /\ Cardinality(Holders(Principal(ai))) >= Limit
  /\ \A old \in Holders(Principal(ai)) : stream[old]
  /\ state' = [state EXCEPT ![ai] = "no session"]
  /\ UNCHANGED stream

OpenStream(ai) ==
  /\ state[ai] = "session"
  /\ stream' = [stream EXCEPT ![ai] = TRUE]
  /\ UNCHANGED state

Leave(ai) ==
  /\ state[ai] # "away"
  /\ state' = [state EXCEPT ![ai] = "away"]
  /\ stream' = [stream EXCEPT ![ai] = FALSE]

Next ==
  \E ai \in Ais :
    \/ ConnectToFreePlace(ai)
    \/ \E old \in Ais : ConnectInPlaceOf(ai, old)
    \/ ConnectWithNoPlace(ai)
    \/ OpenStream(ai)
    \/ Leave(ai)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ state \in [Ais -> {"away", "refused", "session", "no session"}]
  /\ stream \in [Ais -> BOOLEAN]

NobodyIsRefused == \A ai \in Ais : state[ai] # "refused"

APrincipalHoldsItsPlacesOnly ==
  \A principal \in {"person", "other"} : Cardinality(Holders(principal)) <= Limit

OnlyASessionHasAStream == \A ai \in Ais : stream[ai] => state[ai] = "session"
====
