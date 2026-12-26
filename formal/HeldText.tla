---- MODULE HeldText ----
EXTENDS FiniteSets

CONSTANTS Ais, Texts

VARIABLES guestSpokeLast, noAnswerYet, waiting, refused, entries, isFresh, sent

vars == <<guestSpokeLast, noAnswerYet, waiting, refused, entries, isFresh, sent>>

Held == Ais \X Texts

Init ==
  /\ guestSpokeLast = FALSE
  /\ noAnswerYet = FALSE
  /\ waiting = {}
  /\ refused = {}
  /\ entries = {}
  /\ isFresh = TRUE
  /\ sent = {}

RefusedTexts == {held[2] : held \in refused}

Out(held, by) ==
  sent' = {[text |-> held[2], by |-> by, toGuest |-> noAnswerYet, waited |-> held \in waiting, refusedThen |-> RefusedTexts]}

GuestWrites ==
  /\ guestSpokeLast' = TRUE
  /\ noAnswerYet' = TRUE
  /\ sent' = {}
  /\ UNCHANGED <<waiting, refused, entries, isFresh>>

Ask ==
  /\ guestSpokeLast' = guestSpokeLast
  /\ sent' = {}
  /\ UNCHANGED <<noAnswerYet, waiting, refused, entries, isFresh>>

Say(ai, text) ==
  /\ \A other \in Ais : <<other, text>> \notin refused
  /\ IF guestSpokeLast
     THEN /\ {held \in waiting : held[1] = ai} = {}
          /\ waiting' = waiting \cup {<<ai, text>>}
          /\ isFresh' = FALSE
          /\ sent' = {}
          /\ UNCHANGED <<guestSpokeLast, noAnswerYet>>
     ELSE /\ Out(<<ai, text>>, "ai")
          /\ noAnswerYet' = FALSE
          /\ UNCHANGED <<guestSpokeLast, waiting, isFresh>>
  /\ UNCHANGED <<refused, entries>>

ReadHome ==
  /\ entries' = waiting
  /\ isFresh' = TRUE
  /\ sent' = {}
  /\ UNCHANGED <<guestSpokeLast, noAnswerYet, waiting, refused>>

Yes(held) ==
  /\ held \in entries
  /\ held \in waiting
  /\ Out(held, "person")
  /\ guestSpokeLast' = FALSE
  /\ noAnswerYet' = FALSE
  /\ waiting' = waiting \ {held}
  /\ isFresh' = FALSE
  /\ UNCHANGED <<refused, entries>>

No(held) ==
  /\ held \in entries \cap waiting
  /\ refused' = refused \cup {held}
  /\ waiting' = waiting \ {held}
  /\ isFresh' = FALSE
  /\ sent' = {}
  /\ UNCHANGED <<guestSpokeLast, noAnswerYet, entries>>

TimeEnds(held) ==
  /\ held \in waiting
  /\ waiting' = waiting \ {held}
  /\ isFresh' = FALSE
  /\ sent' = {}
  /\ UNCHANGED <<guestSpokeLast, noAnswerYet, refused, entries>>

Next ==
  \/ GuestWrites
  \/ Ask
  \/ \E ai \in Ais, text \in Texts : Say(ai, text)
  \/ ReadHome
  \/ \E held \in Held : Yes(held) \/ No(held) \/ TimeEnds(held)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ guestSpokeLast \in BOOLEAN
  /\ noAnswerYet \in BOOLEAN
  /\ waiting \subseteq Held
  /\ refused \subseteq Held
  /\ entries \subseteq Held
  /\ isFresh \in BOOLEAN

EachHeldTextIsAnEntry == isFresh => entries = waiting

NoTextPastTheYes ==
  \A message \in sent : message.toGuest => message.by = "person"

ARefusedTextStaysRefused ==
  \A message \in sent : message.text \in message.refusedThen => message.by = "person"

OnlyAWaitingTextGetsAYes ==
  \A message \in sent : message.by = "person" => message.waited
====
