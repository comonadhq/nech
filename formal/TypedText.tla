---- MODULE TypedText ----
EXTENDS Naturals

CONSTANT MaxText

None == 0
Texts == 1..MaxText
People == {"viewer", "other"}

VARIABLES isOpen, last, kept, sending, unknown, stored, thrown, replaced,
          owner, namedOwner, sentToOwner, sentToNamed

vars == <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
          owner, namedOwner, sentToOwner, sentToNamed>>

readers == <<owner, namedOwner, sentToOwner, sentToNamed>>

IsFree == sending = None /\ unknown = None

Init ==
  /\ isOpen = TRUE
  /\ last = 0
  /\ kept = None
  /\ sending = None
  /\ unknown = None
  /\ stored = {}
  /\ thrown = None
  /\ replaced = {}
  /\ owner = "viewer"
  /\ namedOwner = "viewer"
  /\ sentToOwner = "viewer"
  /\ sentToNamed = "viewer"

Write ==
  /\ isOpen /\ IsFree /\ last < MaxText
  /\ last' = last + 1
  /\ kept' = last + 1
  /\ replaced' = replaced \cup {kept}
  /\ UNCHANGED <<isOpen, sending, unknown, stored, thrown, readers>>

Leave ==
  /\ isOpen
  /\ isOpen' = FALSE
  /\ kept' = kept
  /\ UNCHANGED <<last, sending, unknown, stored, thrown, replaced, readers>>

ComeBack ==
  /\ ~isOpen
  /\ isOpen' = TRUE
  /\ UNCHANGED <<last, kept, sending, unknown, stored, thrown, replaced, readers>>

GiveToSomebody ==
  /\ owner = "viewer"
  /\ owner' = "other"
  /\ UNCHANGED <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
                 namedOwner, sentToOwner, sentToNamed>>

LookAtOwner ==
  /\ isOpen /\ namedOwner # owner
  /\ namedOwner' = owner
  /\ UNCHANGED <<isOpen, last, kept, sending, unknown, stored, thrown, replaced,
                 owner, sentToOwner, sentToNamed>>

PressSend ==
  /\ isOpen /\ IsFree /\ kept # None
  /\ owner = namedOwner
  /\ sending' = kept
  /\ sentToOwner' = owner
  /\ sentToNamed' = namedOwner
  /\ UNCHANGED <<isOpen, last, kept, unknown, stored, thrown, replaced,
                 owner, namedOwner>>

SendAgain ==
  /\ isOpen /\ sending = None /\ unknown # None
  /\ namedOwner = owner
  /\ sending' = unknown
  /\ unknown' = None
  /\ sentToOwner' = owner
  /\ sentToNamed' = namedOwner
  /\ UNCHANGED <<isOpen, last, kept, stored, thrown, replaced, owner, namedOwner>>

Confirm ==
  /\ sending # None
  /\ stored' = stored \cup {sending}
  /\ sending' = None
  /\ kept' = None
  /\ UNCHANGED <<isOpen, last, unknown, thrown, replaced, readers>>

Refuse ==
  /\ sending # None /\ sending \notin stored
  /\ sending' = None
  /\ UNCHANGED <<isOpen, last, kept, unknown, stored, thrown, replaced, readers>>

LoseAnswer ==
  /\ sending # None
  /\ \/ stored' = stored \cup {sending}
     \/ stored' = stored
  /\ unknown' = sending
  /\ sending' = None
  /\ UNCHANGED <<isOpen, last, kept, thrown, replaced, readers>>

Discard ==
  /\ isOpen /\ IsFree /\ kept # None
  /\ thrown' = kept
  /\ replaced' = replaced \cup {thrown}
  /\ kept' = None
  /\ UNCHANGED <<isOpen, last, sending, unknown, stored, readers>>

DiscardUnknown ==
  /\ isOpen /\ sending = None /\ unknown # None
  /\ IF kept \in stored
       THEN thrown' = thrown /\ replaced' = replaced
       ELSE thrown' = kept /\ replaced' = replaced \cup {thrown}
  /\ kept' = None
  /\ unknown' = None
  /\ UNCHANGED <<isOpen, last, sending, stored, readers>>

BringBack ==
  /\ isOpen /\ IsFree /\ thrown # None
  /\ kept = None
  /\ kept' = thrown
  /\ thrown' = None
  /\ UNCHANGED <<isOpen, last, sending, unknown, stored, replaced, readers>>

Next ==
  \/ Write \/ Leave \/ ComeBack \/ GiveToSomebody \/ LookAtOwner
  \/ PressSend \/ SendAgain \/ Confirm \/ Refuse \/ LoseAnswer
  \/ Discard \/ DiscardUnknown \/ BringBack

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ isOpen \in BOOLEAN
  /\ last \in 0..MaxText
  /\ {kept, sending, unknown, thrown} \subseteq Texts \cup {None}
  /\ stored \subseteq Texts
  /\ replaced \subseteq Texts \cup {None}
  /\ {owner, namedOwner, sentToOwner, sentToNamed} \subseteq People

NoTextIsLost ==
  \A text \in 1..last : text \in stored \cup replaced \cup {kept, thrown}

ADiscardedTextIsNotStored == thrown # None => thrown \notin stored

OnlyTheNamedPersonReadsIt == sentToOwner = sentToNamed
====
