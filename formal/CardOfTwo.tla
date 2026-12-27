---- MODULE CardOfTwo ----
EXTENDS Naturals, Sequences, FiniteSets

VARIABLES joined, asked, lastWord, card, seen, sent, answered

vars == <<joined, asked, lastWord, card, seen, sent, answered>>

People == {"Dana", "Eli"}
Nobody == "nobody"

Has(list, one) == \E i \in 1..Len(list): list[i] = one

Init ==
  /\ joined = <<>>
  /\ asked = <<>>
  /\ lastWord = Nobody
  /\ card = Nobody
  /\ seen = [last |-> Nobody, asked |-> <<>>, joined |-> <<>>]
  /\ sent = FALSE
  /\ answered = {}

Join(one) ==
  /\ ~Has(joined, one)
  /\ joined' = Append(joined, one)
  /\ UNCHANGED <<asked, lastWord, card, seen, sent, answered>>

Ask(one) ==
  /\ Has(joined, one)
  /\ ~Has(asked, one)
  /\ one \notin answered
  /\ asked' = Append(asked, one)
  /\ lastWord' = one
  /\ UNCHANGED <<joined, card, seen, sent, answered>>

SomebodyElseWrites ==
  /\ lastWord' = Nobody
  /\ UNCHANGED <<joined, asked, card, seen, sent, answered>>

NameBoth ==
  /\ card = Nobody
  /\ \A one \in People: Has(joined, one)
  /\ seen' = [last |-> lastWord, asked |-> asked, joined |-> joined]
  /\ card' = IF lastWord # Nobody THEN lastWord ELSE IF asked # <<>> THEN Head(asked) ELSE Head(joined)
  /\ UNCHANGED <<joined, asked, lastWord, sent, answered>>

SayYes ==
  /\ card # Nobody
  /\ ~sent
  /\ sent' = TRUE
  /\ lastWord' = Nobody
  /\ UNCHANGED <<joined, asked, card, seen, answered>>

AnswerGoesOut(one) ==
  /\ Has(asked, one)
  /\ asked' = SelectSeq(asked, LAMBDA other: other # one)
  /\ answered' = answered \cup {one}
  /\ lastWord' = Nobody
  /\ UNCHANGED <<joined, card, seen, sent>>

Next ==
  \/ \E one \in People: Join(one) \/ Ask(one) \/ AnswerGoesOut(one)
  \/ SomebodyElseWrites \/ NameBoth \/ SayYes

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ card \in People \cup {Nobody}
  /\ lastWord \in People \cup {Nobody}
  /\ sent \in BOOLEAN
  /\ answered \subseteq People
  /\ Len(joined) <= Cardinality(People)
  /\ Len(asked) <= Cardinality(People)

TheOldestQuestionCounts ==
  card # Nobody /\ seen.last = Nobody /\ seen.asked # <<>> => card = seen.asked[1]

TheFirstGuestCounts ==
  card # Nobody /\ seen.last = Nobody /\ seen.asked = <<>> => card = seen.joined[1]

TheLastWordCounts ==
  card # Nobody /\ seen.last # Nobody => card = seen.last

AYesAnswersNoQuestion ==
  \A i \in 1..Len(seen.asked): Has(asked, seen.asked[i]) \/ seen.asked[i] \in answered
====
