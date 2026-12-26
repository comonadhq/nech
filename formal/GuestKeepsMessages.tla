---- MODULE GuestKeepsMessages ----
EXTENDS Naturals

CONSTANT MaxWriting, Words

Writings == 1..MaxWriting
Texts == Writings \X Words
Nothing == <<0, "nothing">>

VARIABLES field, nextWriting, nextKey, keys, stored, answered, access,
          isAsking, hasLostUnasked

vars == <<field, nextWriting, nextKey, keys, stored, answered, access,
          isAsking, hasLostUnasked>>

NoKeys == [word \in Words |-> 0]

Init ==
  /\ field = Nothing
  /\ nextWriting = 1
  /\ nextKey = 1
  /\ keys = NoKeys
  /\ stored = {}
  /\ answered = {}
  /\ access = "open"
  /\ isAsking = FALSE
  /\ hasLostUnasked = FALSE

CanUse == access = "open" /\ ~isAsking

Write(word) ==
  /\ CanUse
  /\ field = Nothing
  /\ nextWriting \in Writings
  /\ field' = <<nextWriting, word>>
  /\ nextWriting' = nextWriting + 1
  /\ UNCHANGED <<nextKey, keys, stored, answered, access, isAsking, hasLostUnasked>>

Change(word) ==
  /\ CanUse
  /\ field # Nothing
  /\ field[2] # word
  /\ field' = <<field[1], word>>
  /\ UNCHANGED <<nextWriting, nextKey, keys, stored, answered, access, isAsking, hasLostUnasked>>

KeysOfAnEmptyForm == NoKeys

EmptyTheField ==
  /\ CanUse
  /\ field # Nothing
  /\ field' = Nothing
  /\ keys' = KeysOfAnEmptyForm
  /\ UNCHANGED <<nextWriting, nextKey, stored, answered, access, isAsking, hasLostUnasked>>

KeyFor(word) == IF keys[word] # 0 THEN keys[word] ELSE nextKey

Press(hasArrived, hasAnswer) ==
  /\ CanUse
  /\ field # Nothing
  /\ LET key == KeyFor(field[2])
         isNew == ~\E one \in stored : one.key = key
     IN /\ stored' = IF hasArrived /\ isNew
                     THEN stored \cup {[text |-> field, key |-> key]}
                     ELSE stored
        /\ nextKey' = IF key = nextKey THEN nextKey + 1 ELSE nextKey
        /\ keys' = IF hasAnswer THEN KeysOfAnEmptyForm
                   ELSE [keys EXCEPT ![field[2]] = key]
  /\ answered' = IF hasAnswer THEN answered \cup {field} ELSE answered
  /\ field' = IF hasAnswer THEN Nothing ELSE field
  /\ UNCHANGED <<nextWriting, access, isAsking, hasLostUnasked>>

SendWithAnswer == Press(TRUE, TRUE)
LoseTheAnswer == Press(TRUE, FALSE)
LoseTheMessage == Press(FALSE, FALSE)

BrowserAsks == field # Nothing

GoToAnotherPage ==
  /\ access # "left"
  /\ field' = Nothing
  /\ keys' = NoKeys
  /\ isAsking' = FALSE
  /\ hasLostUnasked' = (hasLostUnasked \/ (field # Nothing /\ ~BrowserAsks))
  /\ UNCHANGED <<nextWriting, nextKey, stored, answered, access>>

PressLeave ==
  /\ CanUse
  /\ isAsking' = TRUE
  /\ UNCHANGED <<field, nextWriting, nextKey, keys, stored, answered, access, hasLostUnasked>>

GoBack ==
  /\ isAsking
  /\ isAsking' = FALSE
  /\ UNCHANGED <<field, nextWriting, nextKey, keys, stored, answered, access, hasLostUnasked>>

Leave ==
  /\ access = "open"
  /\ isAsking
  /\ access' = "left"
  /\ field' = Nothing
  /\ isAsking' = FALSE
  /\ hasLostUnasked' = (hasLostUnasked \/ (field # Nothing /\ ~isAsking))
  /\ UNCHANGED <<nextWriting, nextKey, keys, stored, answered>>

EndTheAccess ==
  /\ access = "open"
  /\ access' = "ended"
  /\ isAsking' = FALSE
  /\ field' = field
  /\ hasLostUnasked' = (hasLostUnasked \/ field' # field)
  /\ UNCHANGED <<nextWriting, nextKey, keys, stored, answered>>

Next ==
  \/ \E word \in Words : Write(word) \/ Change(word)
  \/ EmptyTheField \/ SendWithAnswer \/ LoseTheAnswer \/ LoseTheMessage
  \/ GoToAnotherPage \/ PressLeave \/ GoBack \/ Leave \/ EndTheAccess

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ field \in Texts \cup {Nothing}
  /\ nextWriting \in 1..(MaxWriting + 1)
  /\ keys \in [Words -> 0..nextKey]
  /\ \A one \in stored : one.text \in Texts
  /\ answered \subseteq Texts
  /\ access \in {"open", "ended", "left"}
  /\ {isAsking, hasLostUnasked} \subseteq BOOLEAN

OneTextIsThereOneTime ==
  \A one, other \in stored : one.text = other.text => one = other

AnAnsweredTextIsThere ==
  \A text \in answered : \E one \in stored : one.text = text

NoTextGoesAwayUnasked == ~hasLostUnasked
====
