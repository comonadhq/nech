---- MODULE TypedText ----
EXTENDS Naturals

CONSTANT MaxText, MaxKey

None == 0
Texts == 1..MaxText
People == {"viewer", "other", "nobody"}

VARIABLES isOpen, last, kept, sending, unknown, stored, thrown, replaced,
          key, lastKey, isAgain, owner, namedOwner, sentToOwner, sentToNamed

vars == <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
          key, lastKey, isAgain, owner, namedOwner, sentToOwner, sentToNamed>>

readers == <<owner, namedOwner, sentToOwner, sentToNamed>>
keys == <<key, lastKey, isAgain>>

IsFree == sending = None /\ unknown = None
IsStored(text) == \E one \in stored : one[1] = text

Init ==
  /\ isOpen = TRUE
  /\ last = 0
  /\ kept = None
  /\ sending = None
  /\ unknown = None
  /\ stored = {}
  /\ thrown = None
  /\ replaced = {}
  /\ key = None
  /\ lastKey = 0
  /\ isAgain = FALSE
  /\ owner = "viewer"
  /\ namedOwner = "viewer"
  /\ sentToOwner = "viewer"
  /\ sentToNamed = "viewer"

Write ==
  /\ isOpen /\ IsFree /\ last < MaxText
  /\ last' = last + 1
  /\ kept' = last + 1
  /\ replaced' = replaced \cup {kept}
  /\ UNCHANGED <<isOpen, sending, unknown, stored, thrown, keys, readers>>

Leave ==
  /\ isOpen
  /\ isOpen' = FALSE
  /\ kept' = kept
  /\ UNCHANGED <<last, sending, unknown, stored, thrown, replaced, keys, readers>>

ComeBack ==
  /\ ~isOpen
  /\ isOpen' = TRUE
  /\ UNCHANGED <<last, kept, sending, unknown, stored, thrown, replaced, keys, readers>>

GiveToSomebody ==
  /\ owner' \in People \ {owner}
  /\ UNCHANGED <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
                 keys, namedOwner, sentToOwner, sentToNamed>>

LookAtOwner ==
  /\ isOpen /\ namedOwner # owner
  /\ namedOwner' = owner
  /\ UNCHANGED <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
                 keys, owner, sentToOwner, sentToNamed>>

PressSend ==
  /\ isOpen /\ IsFree /\ kept # None /\ lastKey < MaxKey
  /\ owner = namedOwner
  /\ sending' = kept
  /\ key' = lastKey + 1
  /\ lastKey' = lastKey + 1
  /\ isAgain' = FALSE
  /\ sentToOwner' = owner
  /\ sentToNamed' = namedOwner
  /\ UNCHANGED <<isOpen, last, kept, unknown, stored, thrown, replaced,
                 owner, namedOwner>>

SendAgain ==
  /\ isOpen /\ sending = None /\ unknown # None
  /\ namedOwner = owner
  /\ sending' = unknown
  /\ unknown' = None
  /\ isAgain' = TRUE
  /\ sentToOwner' = owner
  /\ key' = key
  /\ sentToNamed' = namedOwner
  /\ UNCHANGED <<isOpen, last, kept, stored, thrown, replaced, lastKey,
                 owner, namedOwner>>

Confirm ==
  /\ sending # None
  /\ stored' = stored \cup {<<sending, key>>}
  /\ sending' = None
  /\ kept' = None
  /\ UNCHANGED <<isOpen, last, unknown, thrown, replaced, keys, readers>>

Refuse ==
  /\ sending # None
  /\ unknown' = IF isAgain THEN sending ELSE None
  /\ sending' = None
  /\ UNCHANGED <<isOpen, last, kept, stored, thrown, replaced, keys, readers>>

RefuseWithNothingStored ==
  /\ sending # None
  /\ ~IsStored(sending)
  /\ sending' = None
  /\ UNCHANGED <<isOpen, last, kept, unknown, stored, thrown, replaced, keys, readers>>

LoseAnswer ==
  /\ sending # None
  /\ \/ stored' = stored \cup {<<sending, key>>}
     \/ stored' = stored
  /\ unknown' = sending
  /\ sending' = None
  /\ UNCHANGED <<isOpen, last, kept, thrown, replaced, keys, readers>>

Discard ==
  /\ isOpen /\ IsFree /\ kept # None
  /\ thrown' = kept
  /\ replaced' = replaced \cup {thrown}
  /\ kept' = None
  /\ UNCHANGED <<isOpen, last, sending, unknown, stored, keys, readers>>

DiscardUnknown ==
  /\ isOpen /\ sending = None /\ unknown # None
  /\ IF IsStored(kept)
       THEN thrown' = thrown /\ replaced' = replaced
       ELSE thrown' = kept /\ replaced' = replaced \cup {thrown}
  /\ kept' = None
  /\ unknown' = None
  /\ UNCHANGED <<isOpen, last, sending, stored, keys, readers>>

BringBack ==
  /\ isOpen /\ IsFree /\ thrown # None
  /\ kept = None
  /\ kept' = thrown
  /\ thrown' = None
  /\ UNCHANGED <<isOpen, last, sending, unknown, stored, replaced, keys, readers>>

Next ==
  \/ Write \/ Leave \/ ComeBack \/ GiveToSomebody \/ LookAtOwner
  \/ PressSend \/ SendAgain \/ Confirm \/ Refuse
  \/ RefuseWithNothingStored \/ LoseAnswer
  \/ Discard \/ DiscardUnknown \/ BringBack

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ {isOpen, isAgain} \subseteq BOOLEAN
  /\ last \in 0..MaxText
  /\ {kept, sending, unknown, thrown} \subseteq Texts \cup {None}
  /\ stored \subseteq Texts \X (1..MaxKey)
  /\ replaced \subseteq Texts \cup {None}
  /\ {key, lastKey} \subseteq 0..MaxKey
  /\ {owner, namedOwner, sentToOwner, sentToNamed} \subseteq People

NoTextIsLost ==
  \A text \in 1..last :
    IsStored(text) \/ text \in replaced \cup {kept, thrown}

NoTextIsThereTwoTimes ==
  \A one, other \in stored : one[1] = other[1] => one = other

ADiscardedTextIsNotStored == thrown # None => ~IsStored(thrown)

OnlyTheNamedPersonReadsIt == sentToOwner = sentToNamed
====
