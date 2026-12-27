---- MODULE KeptText ----
EXTENDS Naturals, FiniteSets

CONSTANTS People, Tabs, Texts, Seeds, SignOuts

VARIABLES signedIn, cookie, late, outs, nextSeed, nextText, page, copy, arrived, promised

vars == <<signedIn, cookie, late, outs, nextSeed, nextText, page, copy, arrived, promised>>

Nobody == "nobody"
None == [kind |-> "none"]
Secret(seed, person, born) ==
  [kind |-> "secret", seed |-> seed, person |-> person, born |-> born]
Written(text, owner, epoch, key) ==
  [kind |-> "text", text |-> text, owner |-> owner, epoch |-> epoch, key |-> key]
Locked(written, aside, seed, person) ==
  [kind |-> "locked", written |-> written, aside |-> aside,
   seed |-> seed, person |-> person]
Page(person, seed, since) ==
  [kind |-> "page", person |-> person, seed |-> seed, since |-> since,
   hasRead |-> FALSE, written |-> None, aside |-> {}]
All(place) == ({place.written} \ {None}) \cup place.aside
TextsIn(place) == IF place = None THEN {} ELSE {one.text : one \in All(place)}

SeenNow(written) ==
  IF written = None THEN None ELSE [written EXCEPT !.epoch = outs]
AllSeenNow(aside) == {SeenNow(one) : one \in aside}

Init ==
  /\ signedIn = Nobody
  /\ cookie = None
  /\ late = None
  /\ outs = 0
  /\ nextSeed = 1
  /\ nextText = 1
  /\ page = [tab \in Tabs |-> None]
  /\ copy = [tab \in Tabs |-> None]
  /\ arrived = {}
  /\ promised = [tab \in Tabs |-> {}]

Counts(secret, person) ==
  /\ secret.kind = "secret"
  /\ secret.person = person
  /\ secret.born = outs

SignIn(person) ==
  /\ signedIn = Nobody
  /\ signedIn' = person
  /\ UNCHANGED <<cookie, late, outs, nextSeed, nextText, page, copy, arrived, promised>>

EndTheSession ==
  /\ signedIn # Nobody
  /\ signedIn' = Nobody
  /\ UNCHANGED <<cookie, late, outs, nextSeed, nextText, page, copy, arrived, promised>>

SignOut(tab) ==
  /\ signedIn # Nobody
  /\ outs < SignOuts
  /\ signedIn' = Nobody
  /\ outs' = outs + 1
  /\ cookie' = None
  /\ page' = [page EXCEPT ![tab] = None]
  /\ copy' = [copy EXCEPT ![tab] = None]
  /\ promised' = [promised EXCEPT ![tab] = {}]
  /\ UNCHANGED <<late, nextSeed, nextText, arrived>>

StartALateAnswer ==
  /\ late = None
  /\ cookie.kind = "secret"
  /\ late' = cookie
  /\ UNCHANGED <<signedIn, cookie, outs, nextSeed, nextText, page, copy, arrived, promised>>

TheLateAnswerComes ==
  /\ late.kind = "secret"
  /\ cookie' = late
  /\ late' = None
  /\ UNCHANGED <<signedIn, outs, nextSeed, nextText, page, copy, arrived, promised>>

Opens(kept, seed, person) ==
  kept.kind = "locked" /\ kept.seed = seed /\ kept.person = person

Load(tab) ==
  /\ signedIn # Nobody
  /\ LET isKept == Counts(cookie, signedIn)
         secret == IF isKept THEN cookie ELSE Secret(nextSeed, signedIn, outs)
     IN /\ isKept \/ nextSeed \in Seeds
        /\ cookie' = secret
        /\ nextSeed' = IF isKept THEN nextSeed ELSE nextSeed + 1
        /\ page' = [page EXCEPT ![tab] = Page(signedIn, secret.seed, outs)]
        /\ promised' = [promised EXCEPT ![tab] =
             IF Opens(copy[tab], secret.seed, signedIn) THEN promised[tab] ELSE {}]
  /\ UNCHANGED <<signedIn, late, outs, nextText, copy, arrived>>

Read(tab) ==
  LET here == page[tab]
      kept == copy[tab]
      isRight == Opens(kept, here.seed, here.person)
      old == IF isRight THEN kept.written ELSE None
      older == IF isRight THEN kept.aside ELSE {}
      isFree == here.written = None
  IN /\ here.kind = "page"
     /\ ~here.hasRead
     /\ page' = [page EXCEPT ![tab] =
          [here EXCEPT !.hasRead = TRUE,
                       !.written = IF isFree THEN old ELSE here.written,
                       !.aside = IF isFree THEN older ELSE older \cup ({old} \ {None})]]
     /\ copy' = [copy EXCEPT ![tab] = IF isRight THEN kept ELSE None]
     /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, nextText, arrived, promised>>

Type(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.written = None
  /\ nextText \in Texts
  /\ nextText' = nextText + 1
  /\ page' = [page EXCEPT ![tab] =
       [here EXCEPT !.written = Written(nextText, here.person, outs, nextText)]]
  /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, copy, arrived, promised>>

Lock(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.hasRead
  /\ copy' = [copy EXCEPT ![tab] =
       IF TextsIn(here) = {} THEN None
       ELSE Locked(here.written, here.aside, here.seed, here.person)]
  /\ promised' = [promised EXCEPT ![tab] = promised[tab] \cup TextsIn(here)]
  /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, nextText, page, arrived>>

Send(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ here.written.kind = "text"
  /\ signedIn = here.person
  /\ arrived' = arrived \cup {<<here.written.text, here.written.key>>}
  /\ page' = [page EXCEPT ![tab] = [here EXCEPT !.written = None]]
  /\ promised' = [promised EXCEPT ![tab] = promised[tab] \ {here.written.text}]
  /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, nextText, copy>>

BringBack(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ \E one \in here.aside :
       page' = [page EXCEPT ![tab] =
         [here EXCEPT !.written = one,
                      !.aside = (here.aside \ {one})
                                  \cup ({here.written} \ {None})]]
  /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, nextText, copy, arrived, promised>>

AskForALayout(tab) ==
  LET here == page[tab] IN
  /\ here.kind = "page"
  /\ signedIn # Nobody
  /\ Counts(cookie, signedIn)
  /\ page' = [page EXCEPT ![tab] =
       IF signedIn # here.person THEN None
       ELSE [here EXCEPT !.seed = cookie.seed,
                         !.written = SeenNow(here.written),
                         !.aside = AllSeenNow(here.aside)]]
  /\ promised' = [promised EXCEPT ![tab] =
       IF signedIn # here.person \/ here.seed # cookie.seed
       THEN {} ELSE promised[tab]]
  /\ UNCHANGED <<signedIn, cookie, late, outs, nextSeed, nextText, copy, arrived>>

Next ==
  \/ \E person \in People : SignIn(person)
  \/ EndTheSession
  \/ StartALateAnswer
  \/ TheLateAnswerComes
  \/ \E tab \in Tabs :
       \/ SignOut(tab)
       \/ Load(tab)
       \/ Read(tab)
       \/ Type(tab)
       \/ Lock(tab)
       \/ Send(tab)
       \/ BringBack(tab)
       \/ AskForALayout(tab)

Spec == Init /\ [][Next]_vars

APageShowsOnlyTextsOfItsPerson ==
  \A tab \in Tabs : page[tab].kind = "page" =>
    \A one \in All(page[tab]) : one.owner = page[tab].person

NothingFromBeforeASignOutOpens ==
  \A tab \in Tabs : page[tab].kind = "page" =>
    \A one \in All(page[tab]) : one.epoch >= page[tab].since

ATextArrivesOneTime ==
  \A one, other \in arrived : one[1] = other[1] => one = other

AKeptTextStays ==
  \A tab \in Tabs : page[tab].kind = "page" =>
    promised[tab] \subseteq TextsIn(page[tab]) \cup TextsIn(copy[tab])
====
