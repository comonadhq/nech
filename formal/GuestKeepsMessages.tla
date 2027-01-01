---- MODULE GuestKeepsMessages ----
EXTENDS Naturals

CONSTANT MaxWriting, Words

Writings == 1..MaxWriting
Texts == Writings \X Words
Nothing == <<0, "nothing">>

VARIABLES field, changed, nextWriting, nextKey, keys, stored, answered, access,
          isAsking, hasLostUnasked

vars == <<field, changed, nextWriting, nextKey, keys, stored, answered, access,
          isAsking, hasLostUnasked>>

NoKeys == [word \in Words |-> 0]

Init ==
  /\ field = Nothing
  /\ changed = {}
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
  /\ UNCHANGED <<changed, nextKey, keys, stored, answered, access, isAsking, hasLostUnasked>>

Change(word) ==
  /\ CanUse
  /\ field # Nothing
  /\ field[2] # word
  /\ field' = <<field[1], word>>
  /\ changed' = changed \cup {field[1]}
  /\ UNCHANGED <<nextWriting, nextKey, keys, stored, answered, access, isAsking, hasLostUnasked>>

TheListLosesAFile(word) ==
  /\ CanUse
  /\ field # Nothing
  /\ field[2] # word
  /\ field' = IF keys[field[2]] # 0 THEN field ELSE <<field[1], word>>
  /\ UNCHANGED <<changed, nextWriting, nextKey, keys, stored, answered, access, isAsking, hasLostUnasked>>

EmptyTheField ==
  /\ CanUse
  /\ field # Nothing
  /\ field' = Nothing
  /\ keys' = NoKeys
  /\ UNCHANGED <<changed, nextWriting, nextKey, stored, answered, access, isAsking, hasLostUnasked>>

KeyFor(word) == IF keys[word] # 0 THEN keys[word] ELSE nextKey

Store(text, key) ==
  /\ nextKey' = IF key = nextKey THEN nextKey + 1 ELSE nextKey
  /\ stored' = IF \E one \in stored : one.key = key
               THEN stored
               ELSE stored \cup {[text |-> text, key |-> key]}

SendWithAnswer ==
  /\ CanUse
  /\ field # Nothing
  /\ Store(field, KeyFor(field[2]))
  /\ answered' = answered \cup {field}
  /\ field' = Nothing
  /\ keys' = NoKeys
  /\ UNCHANGED <<changed, nextWriting, access, isAsking, hasLostUnasked>>

LoseTheAnswer ==
  /\ CanUse
  /\ field # Nothing
  /\ LET key == KeyFor(field[2]) IN
       /\ Store(field, key)
       /\ keys' = [keys EXCEPT ![field[2]] = key]
  /\ UNCHANGED <<changed, field, nextWriting, answered, access, isAsking, hasLostUnasked>>

LoseTheMessage ==
  /\ CanUse
  /\ field # Nothing
  /\ LET key == KeyFor(field[2]) IN
       /\ nextKey' = IF key = nextKey THEN nextKey + 1 ELSE nextKey
       /\ keys' = [keys EXCEPT ![field[2]] = key]
  /\ UNCHANGED <<changed, field, nextWriting, stored, answered, access, isAsking, hasLostUnasked>>

BrowserAsks == field # Nothing

GoToAnotherPage ==
  /\ access # "left"
  /\ field' = Nothing
  /\ keys' = NoKeys
  /\ isAsking' = FALSE
  /\ hasLostUnasked' = (hasLostUnasked \/ (field # Nothing /\ ~BrowserAsks))
  /\ UNCHANGED <<changed, nextWriting, nextKey, stored, answered, access>>

PressLeave ==
  /\ CanUse
  /\ isAsking' = TRUE
  /\ UNCHANGED <<changed, field, nextWriting, nextKey, keys, stored, answered, access, hasLostUnasked>>

GoBack ==
  /\ isAsking
  /\ isAsking' = FALSE
  /\ UNCHANGED <<changed, field, nextWriting, nextKey, keys, stored, answered, access, hasLostUnasked>>

Leave ==
  /\ access = "open"
  /\ isAsking
  /\ access' = "left"
  /\ field' = Nothing
  /\ isAsking' = FALSE
  /\ hasLostUnasked' = (hasLostUnasked \/ (field # Nothing /\ ~isAsking))
  /\ UNCHANGED <<changed, nextWriting, nextKey, keys, stored, answered>>

EndTheAccess ==
  /\ access = "open"
  /\ access' = "ended"
  /\ isAsking' = FALSE
  /\ field' = field
  /\ hasLostUnasked' = (hasLostUnasked \/ field' # field)
  /\ UNCHANGED <<changed, nextWriting, nextKey, keys, stored, answered>>

RestAfterLeaving == access = "left" /\ UNCHANGED vars

Next ==
  \/ \E word \in Words : Write(word) \/ Change(word) \/ TheListLosesAFile(word)
  \/ EmptyTheField \/ SendWithAnswer \/ LoseTheAnswer \/ LoseTheMessage
  \/ GoToAnotherPage \/ PressLeave \/ GoBack \/ Leave \/ EndTheAccess
  \/ RestAfterLeaving

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ field \in Texts \cup {Nothing}
  /\ changed \subseteq Writings
  /\ nextWriting \in 1..(MaxWriting + 1)
  /\ keys \in [Words -> 0..nextKey]
  /\ \A one \in stored : one.text \in Texts
  /\ answered \subseteq Texts
  /\ access \in {"open", "ended", "left"}
  /\ {isAsking, hasLostUnasked} \subseteq BOOLEAN

OneTextIsThereOneTime ==
  \A one, other \in stored : one.text = other.text => one = other

AnUnchangedWritingIsThereOneTime ==
  \A one, other \in stored :
    one.text[1] = other.text[1] /\ one.text[1] \notin changed => one = other

AnAnsweredTextIsThere ==
  \A text \in answered : \E one \in stored : one.text = text

NoTextGoesAwayUnasked == ~hasLostUnasked
====
