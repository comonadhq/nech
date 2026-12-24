---- MODULE TabPerson ----
EXTENDS Naturals

CONSTANTS People, Clients

VARIABLES session, client, storage, tab, draft, stored, refused, marked, unconfirmed, reloads

vars == <<session, client, storage, tab, draft, stored, refused, marked, unconfirmed, reloads>>

Nobody == "nobody"
Loading == "loading"
Nothing == [text |-> Nobody, sender |-> Nobody, client |-> "new"]
NoRefusal == [tab |-> Nobody, session |-> Nobody, client |-> "new"]

Init ==
  /\ session \in People
  /\ client \in Clients
  /\ storage \in BOOLEAN
  /\ tab = session
  /\ draft = Nobody
  /\ stored = Nothing
  /\ refused = NoRefusal
  /\ marked = FALSE
  /\ unconfirmed = FALSE
  /\ reloads = 0

IsOpen == tab \in People

CheckPerson ==
  CASE client = "old" -> "missing"
    [] client = "new" /\ tab = session -> "same"
    [] client = "new" /\ tab # session -> "different"

ChangePerson(person) ==
  /\ person # session
  /\ session' = person
  /\ UNCHANGED <<client, storage, tab, draft, stored, refused, marked, unconfirmed, reloads>>

WriteText ==
  /\ IsOpen
  /\ draft' = tab
  /\ UNCHANGED <<session, client, storage, tab, stored, refused, marked, unconfirmed, reloads>>

AcceptText ==
  /\ IsOpen
  /\ draft # Nobody
  /\ CheckPerson = "same"
  /\ stored' = [text |-> draft, sender |-> session, client |-> client]
  /\ draft' = Nobody
  /\ unconfirmed' = FALSE
  /\ reloads' = 0
  /\ UNCHANGED <<session, client, storage, tab, refused, marked>>

RefuseCall ==
  /\ IsOpen
  /\ CheckPerson # "same"
  /\ refused' = [tab |-> tab, session |-> session, client |-> client]
  /\ IF CheckPerson = "different" /\ ~unconfirmed /\ storage
     THEN /\ tab' = Loading
          /\ draft' = Nobody
          /\ marked' = TRUE
          /\ reloads' = reloads + 1
     ELSE UNCHANGED <<tab, draft, marked, reloads>>
  /\ UNCHANGED <<session, client, storage, stored, unconfirmed>>

OpenLayoutOfSession ==
  /\ IsOpen
  /\ tab # session
  /\ tab' = Loading
  /\ draft' = Nobody
  /\ marked' = storage
  /\ UNCHANGED <<session, client, storage, stored, refused, unconfirmed, reloads>>

LoadPage(person) ==
  /\ tab = Loading
  /\ tab' = person
  /\ client' = "new"
  /\ unconfirmed' = marked
  /\ marked' = FALSE
  /\ UNCHANGED <<session, storage, draft, stored, refused, reloads>>

Next ==
  \/ \E person \in People : ChangePerson(person)
  \/ WriteText
  \/ AcceptText
  \/ RefuseCall
  \/ OpenLayoutOfSession
  \/ \E person \in People : LoadPage(person)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ session \in People
  /\ client \in Clients
  /\ storage \in BOOLEAN
  /\ tab \in People \cup {Loading}
  /\ draft \in People \cup {Nobody}
  /\ stored.text \in People \cup {Nobody}
  /\ stored.sender \in People \cup {Nobody}
  /\ marked \in BOOLEAN
  /\ unconfirmed \in BOOLEAN
  /\ reloads \in Nat

TextKeepsItsAuthor == stored.text = stored.sender

OldClientStoresNothing == stored.client # "old"

NoTextOfAnother == draft # Nobody => draft = tab

SamePersonIsNeverRefused == refused.tab # Nobody => (refused.client = "old" \/ refused.tab # refused.session)

OneReloadWithoutAnAnswer == reloads <= 1
====
