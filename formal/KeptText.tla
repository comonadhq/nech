---- MODULE KeptText ----
EXTENDS Naturals, FiniteSets

CONSTANTS People, Tabs, Texts, Sessions, Changeable

VARIABLES signedIn, session, nextText, page, copy, arrived, promised, decided

vars == <<signedIn, session, nextText, page, copy, arrived, promised, decided>>

Nobody == "nobody"
None == [kind |-> "none"]
Written(text, person, since, key) ==
  [kind |-> "text", text |-> text, form |-> 1, owner |-> person, since |-> since,
   key |-> key, isAsked |-> FALSE]
Page(person, since) ==
  [kind |-> "page", person |-> person, session |-> since, hasRead |-> FALSE,
   written |-> None, aside |-> {}, out |-> {}]
Locked(texts, here) ==
  [kind |-> "locked", texts |-> texts, person |-> here.person, session |-> here.session]
All(here) == ({here.written} \ {None}) \cup here.aside \cup here.out
Kept(one) == [one EXCEPT !.isAsked = FALSE]
KeyAfter(one) == one.key + Cardinality(Texts)
IsUsed(one) == \E old \in arrived : old.key = one.key /\ old.form # one.form
TextsIn(place) == {one.text : one \in place}
InPage(tab) == IF page[tab] = None THEN {} ELSE All(page[tab])
InCopy(tab) == IF copy[tab] = None THEN {} ELSE copy[tab].texts

Init ==
  /\ signedIn = Nobody
  /\ session = 0
  /\ nextText = 1
  /\ page = [tab \in Tabs |-> None]
  /\ copy = [tab \in Tabs |-> None]
  /\ arrived = {}
  /\ promised = [tab \in Tabs |-> {}]
  /\ decided = {}

SignIn(person) ==
  /\ signedIn = Nobody
  /\ session < Sessions
  /\ signedIn' = person
  /\ session' = session + 1
  /\ UNCHANGED <<nextText, page, copy, arrived, promised, decided>>

TheSessionEnds ==
  /\ signedIn # Nobody
  /\ signedIn' = Nobody
  /\ UNCHANGED <<session, nextText, page, copy, arrived, promised, decided>>

SignOutWithAnswer(tab) ==
  /\ signedIn # Nobody
  /\ page[tab].kind = "page"
  /\ signedIn' = Nobody
  /\ page' = [page EXCEPT ![tab] = None]
  /\ copy' = [copy EXCEPT ![tab] = None]
  /\ promised' = [promised EXCEPT ![tab] = {}]
  /\ UNCHANGED <<session, nextText, arrived, decided>>

Opens(kept, person, since) ==
  kept.kind = "locked" /\ kept.person = person /\ kept.session = since

Load(tab) ==
  /\ signedIn # Nobody
  /\ page' = [page EXCEPT ![tab] = Page(signedIn, session)]
  /\ promised' = [promised EXCEPT ![tab] =
       IF Opens(copy[tab], signedIn, session) THEN promised[tab] ELSE {}]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, decided>>

Read(tab) ==
  LET here == page[tab]
      old == IF Opens(copy[tab], here.person, here.session) THEN copy[tab].texts ELSE {}
  IN /\ here.kind = "page"
     /\ ~here.hasRead
     /\ \/ /\ here.written = None
           /\ old # {}
           /\ \E one \in old :
                page' = [page EXCEPT ![tab] =
                  [here EXCEPT !.hasRead = TRUE, !.written = one, !.aside = old \ {one}]]
        \/ /\ here.written # None \/ old = {}
           /\ page' = [page EXCEPT ![tab] =
                [here EXCEPT !.hasRead = TRUE, !.aside = old]]
     /\ copy' = [copy EXCEPT ![tab] = IF old = {} THEN None ELSE copy[tab]]
     /\ UNCHANGED <<signedIn, session, nextText, arrived, promised, decided>>

Type(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.written = None
  /\ nextText \in Texts
  /\ nextText' = nextText + 1
  /\ page' = [page EXCEPT ![tab] =
       [here EXCEPT !.written = Written(nextText, here.person, here.session, nextText)]]
  /\ UNCHANGED <<signedIn, session, copy, arrived, promised, decided>>

Change(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.written.kind = "text"
  /\ here.written.form = 1
  /\ here.written.text \in Changeable
  /\ here.written.key = here.written.text
  /\ page' = [page EXCEPT ![tab] = [here EXCEPT !.written.form = 2]]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, promised, decided>>

Lock(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.hasRead
  /\ copy' = [copy EXCEPT ![tab] =
       IF All(here) = {} THEN None ELSE Locked({Kept(one) : one \in All(here)}, here)]
  /\ promised' = [promised EXCEPT ![tab] = promised[tab] \cup TextsIn(All(here))]
  /\ UNCHANGED <<signedIn, session, nextText, page, arrived, decided>>

PressSend(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.written.kind = "text"
  /\ page' = [page EXCEPT ![tab] =
       [here EXCEPT !.written = None, !.out = here.out \cup {here.written}]]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, promised, decided>>

TheServerTakes(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ signedIn = here.person
  /\ \E one \in here.out :
       /\ ~one.isAsked
       /\ ~IsUsed(one)
       /\ arrived' = arrived \cup {[text |-> one.text, form |-> one.form, key |-> one.key]}
       /\ \/ page' = page
          \/ page' = [page EXCEPT ![tab] = [here EXCEPT !.out = here.out \ {one}]]
       /\ promised' = [promised EXCEPT ![tab] = promised[tab] \ {one.text}]
  /\ UNCHANGED <<signedIn, session, nextText, copy, decided>>

TheServerAsks(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ signedIn = here.person
  /\ \E one \in here.out :
       /\ ~one.isAsked
       /\ IsUsed(one)
       /\ page' = [page EXCEPT ![tab] =
            [here EXCEPT !.out = (here.out \ {one}) \cup {[one EXCEPT !.isAsked = TRUE]}]]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, promised, decided>>

Retry(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ \E one \in here.out :
       /\ one.isAsked
       /\ page' = [page EXCEPT ![tab] =
            [here EXCEPT !.out = (here.out \ {one}) \cup
              {[one EXCEPT !.isAsked = FALSE, !.key = KeyAfter(one)]}]]
       /\ decided' = decided \cup {KeyAfter(one)}
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, promised>>

BringBack(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ \E one \in here.aside :
       page' = [page EXCEPT ![tab] =
         [here EXCEPT !.written = one,
                      !.aside = (here.aside \ {one}) \cup ({here.written} \ {None})]]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, promised, decided>>

ANewLayoutComes(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ signedIn # Nobody
  /\ page' = [page EXCEPT ![tab] = IF signedIn # here.person THEN None ELSE here]
  /\ promised' = [promised EXCEPT ![tab] =
       IF signedIn # here.person THEN {} ELSE promised[tab]]
  /\ UNCHANGED <<signedIn, session, nextText, copy, arrived, decided>>

NothingMoreHappens ==
  /\ signedIn = Nobody
  /\ session = Sessions
  /\ UNCHANGED vars

Next ==
  \/ NothingMoreHappens
  \/ \E person \in People : SignIn(person)
  \/ TheSessionEnds
  \/ \E tab \in Tabs :
       \/ SignOutWithAnswer(tab)
       \/ Load(tab)
       \/ Read(tab)
       \/ Type(tab)
       \/ Lock(tab)
       \/ PressSend(tab)
       \/ TheServerTakes(tab)
       \/ TheServerAsks(tab)
       \/ Retry(tab)
       \/ Change(tab)
       \/ BringBack(tab)
       \/ ANewLayoutComes(tab)

Spec == Init /\ [][Next]_vars

APageShowsOnlyTextsOfItsPerson ==
  \A tab \in Tabs : \A one \in InPage(tab) : one.owner = page[tab].person

NothingFromAnEarlierSessionOpens ==
  \A tab \in Tabs : \A one \in InPage(tab) : one.since = page[tab].session

ATextArrivesOneTime ==
  \A one, other \in arrived :
    one.text = other.text /\ one # other => {one.key, other.key} \cap decided # {}

ANewKeyNeedsADecision ==
  \A tab \in Tabs : \A one \in InPage(tab) \cup InCopy(tab) :
    one.key = one.text \/ one.key \in decided

AKeptTextStays ==
  \A tab \in Tabs : page[tab].kind = "page" =>
    promised[tab] \subseteq TextsIn(InPage(tab)) \cup TextsIn(InCopy(tab))
====
