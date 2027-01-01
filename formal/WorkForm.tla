------------------------------ MODULE WorkForm ------------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS Chats, People, None, MaxTexts

VARIABLES members, person, wanted, textId, keyOfText, isOpen, isDiscarded,
          sending, unknown, stored, confirmed, fact, seenFact

vars == <<members, person, wanted, textId, keyOfText, isOpen, isDiscarded,
          sending, unknown, stored, confirmed, fact, seenFact>>

Shared(p) == {c \in Chats : p \in members[c]}
Shown ==
  IF person = None \/ Shared(person) = {} THEN None
  ELSE IF wanted \in Shared(person) THEN wanted
  ELSE CHOOSE c \in Shared(person) : TRUE

Message == [text : 1..MaxTexts, key : 1..(MaxTexts * 2), chat : Chats,
            person : People, shown : Chats, fact : 1..2, seen : 1..2]
Free == sending = None /\ unknown = None

TypeOK ==
  /\ members \in [Chats -> SUBSET People]
  /\ person \in People \cup {None}
  /\ wanted \in Chats \cup {None}
  /\ textId \in 0..MaxTexts
  /\ sending \in Message \cup {None}
  /\ unknown \in Message \cup {None}
  /\ stored \subseteq Message
  /\ confirmed \subseteq 1..MaxTexts
  /\ fact \in 1..2 /\ seenFact \in 1..2

Init ==
  /\ members \in [Chats -> SUBSET People]
  /\ person = None /\ wanted = None /\ textId = 0 /\ keyOfText = 0
  /\ isOpen = TRUE /\ isDiscarded = FALSE
  /\ sending = None /\ unknown = None /\ stored = {} /\ confirmed = {}
  /\ fact = 1 /\ seenFact = 1

HasText == textId > 0 /\ textId \notin confirmed /\ ~isDiscarded

WriteText ==
  /\ isOpen /\ Free /\ ~HasText /\ textId < MaxTexts
  /\ textId' = textId + 1 /\ isDiscarded' = FALSE
  /\ UNCHANGED <<members, person, wanted, keyOfText, isOpen, sending, unknown,
                 stored, confirmed, fact, seenFact>>

ChoosePerson(p) ==
  /\ isOpen /\ Free /\ person' = p
  /\ UNCHANGED <<members, wanted, textId, keyOfText, isOpen, isDiscarded,
                 sending, unknown, stored, confirmed, fact, seenFact>>

ChooseChat(c) ==
  /\ isOpen /\ Free /\ person # None /\ c \in Shared(person) /\ wanted' = c
  /\ UNCHANGED <<members, person, textId, keyOfText, isOpen, isDiscarded,
                 sending, unknown, stored, confirmed, fact, seenFact>>

PressSend ==
  /\ isOpen /\ Free /\ HasText /\ Shown # None
  /\ keyOfText < MaxTexts * 2
  /\ keyOfText' = keyOfText + 1
  /\ sending' = [text |-> textId, key |-> keyOfText + 1, chat |-> Shown,
                 person |-> person, shown |-> Shown, fact |-> seenFact,
                 seen |-> seenFact]
  /\ UNCHANGED <<members, person, wanted, textId, isOpen, isDiscarded, unknown,
                 stored, confirmed, fact, seenFact>>

SendAgain ==
  /\ isOpen /\ unknown # None
  /\ sending' = unknown /\ unknown' = None
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, stored, confirmed, fact, seenFact>>

IsPermitted(m) == m.person \in members[m.chat] /\ m.fact = fact
IsStored(m) == \E s \in stored : s.key = m.key

StoreMessage ==
  /\ sending # None
  /\ IF IsStored(sending)
     THEN stored' = stored
     ELSE IsPermitted(sending) /\ stored' = stored \cup {sending}
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, sending, unknown, confirmed, fact, seenFact>>

ConfirmMessage ==
  /\ sending # None /\ IsStored(sending)
  /\ confirmed' = confirmed \cup {sending.text}
  /\ sending' = None
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, unknown, stored, fact, seenFact>>

LoseAnswer ==
  /\ sending # None
  /\ unknown' = sending /\ sending' = None
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, stored, confirmed, fact, seenFact>>

RefuseMessage ==
  /\ sending # None /\ ~IsStored(sending) /\ ~IsPermitted(sending)
  /\ sending' = None
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, unknown, stored, confirmed, fact, seenFact>>

LookAtFact ==
  /\ isOpen /\ Free /\ seenFact # fact /\ seenFact' = fact
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, sending, unknown, stored, confirmed, fact>>

ChangeFact ==
  /\ fact = 1 /\ fact' = 2
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen,
                 isDiscarded, sending, unknown, stored, confirmed, seenFact>>

LeaveChat(p, c) ==
  /\ p \in members[c]
  /\ members' = [members EXCEPT ![c] = @ \ {p}]
  /\ UNCHANGED <<person, wanted, textId, keyOfText, isOpen, isDiscarded,
                 sending, unknown, stored, confirmed, fact, seenFact>>

CloseForm ==
  /\ isOpen' = ~isOpen
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isDiscarded,
                 sending, unknown, stored, confirmed, fact, seenFact>>

DiscardText ==
  /\ isOpen /\ sending = None /\ HasText
  /\ isDiscarded' = TRUE /\ unknown' = None
  /\ UNCHANGED <<members, person, wanted, textId, keyOfText, isOpen, sending,
                 stored, confirmed, fact, seenFact>>

Next ==
  \/ WriteText \/ PressSend \/ SendAgain \/ StoreMessage \/ ConfirmMessage
  \/ LoseAnswer \/ RefuseMessage \/ LookAtFact \/ ChangeFact \/ CloseForm
  \/ DiscardText
  \/ \E p \in People : ChoosePerson(p) \/ \E c \in Chats : LeaveChat(p, c)
  \/ \E c \in Chats : ChooseChat(c)

Spec == Init /\ [][Next]_vars

ATextIsStoredOneTime ==
  \A one, other \in stored : one.text = other.text => one = other
ATextGoesToTheChatThatTheFormShowed == \A s \in stored : s.chat = s.shown
APersonGetsOnlyAFactThatTheSenderSaw == \A s \in stored : s.fact = s.seen
ATextEndsOnlyAfterItIsStored ==
  \A t \in confirmed : \E s \in stored : s.text = t
AnUnknownResultStopsAnOtherSend == unknown # None => sending = None
=============================================================================
