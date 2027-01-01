---- MODULE PhoneChats ----
EXTENDS Naturals, Sequences

Channels == {"office"}
Directs == {"bob", "claude"}
Chats == Channels \cup Directs
MostNew == 2
LongestHistory == 4

VARIABLES history, unread, mentions, order, shown, tabNumber, goesBack

vars == <<history, unread, mentions, order, shown, tabNumber, goesBack>>

Top == history[Len(history)]
Below == SubSeq(history, 1, Len(history) - 1)
IsChat(step) == step \in Chats
ForYou(chat, new, named) == IF chat \in Channels THEN named[chat] ELSE new[chat]
Sum(new, named) ==
  ForYou("office", new, named) + ForYou("bob", new, named)
    + ForYou("claude", new, named)
Rows(rows) == {rows[place] : place \in 1..Len(rows)}

RECURSIVE StepOfChats(_)
StepOfChats(steps) ==
  IF Len(steps) = 0 THEN 0
  ELSE IF steps[Len(steps)] = "chats" THEN Len(steps)
  ELSE IF IsChat(steps[Len(steps)])
       THEN StepOfChats(SubSeq(steps, 1, Len(steps) - 1))
  ELSE 0

Init ==
  /\ history = <<"work">>
  /\ unread = [chat \in Chats |-> 0]
  /\ mentions = [chat \in Chats |-> 0]
  /\ order = <<"office", "bob">>
  /\ shown = order
  /\ tabNumber = 0
  /\ goesBack = 0

SameNumbers == UNCHANGED <<unread, mentions, order, shown, tabNumber>>

OpenPage ==
  \E next \in {"home", "chats"} \cup Rows(order) :
    /\ Len(history) < LongestHistory
    /\ next # Top
    /\ history' = Append(history, next)
    /\ goesBack' = 0
    /\ SameNumbers

PressBack ==
  /\ IsChat(Top)
  /\ LET step == StepOfChats(Below)
     IN history' = IF step = 0 THEN Append(Below, "chats")
                   ELSE SubSeq(history, 1, step)
  /\ goesBack' = goesBack + 1
  /\ SameNumbers

Gesture ==
  /\ Len(history) > 1
  /\ history' = Below
  /\ goesBack' = goesBack + 1
  /\ SameNumbers

NewMessage ==
  \E chat \in Chats, isNamed \in BOOLEAN :
    /\ unread[chat] < MostNew
    /\ unread' = [unread EXCEPT ![chat] = @ + 1]
    /\ mentions' = [mentions EXCEPT ![chat] = @ + IF isNamed THEN 1 ELSE 0]
    /\ order' = IF chat \in Rows(order) THEN order ELSE Append(order, chat)
    /\ shown' = order
    /\ tabNumber' = Sum(unread', mentions')
    /\ UNCHANGED <<history, goesBack>>

ReadTheChat ==
  /\ IsChat(Top)
  /\ unread[Top] > 0
  /\ unread' = [unread EXCEPT ![Top] = 0]
  /\ mentions' = [mentions EXCEPT ![Top] = 0]
  /\ shown' = order
  /\ tabNumber' = Sum(unread', mentions')
  /\ UNCHANGED <<history, order, goesBack>>

Next == OpenPage \/ PressBack \/ Gesture \/ NewMessage \/ ReadTheChat

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ Rows(history) \subseteq {"work", "home", "chats"} \cup Chats
  /\ unread \in [Chats -> 0..MostNew]
  /\ mentions \in [Chats -> 0..MostNew]
  /\ tabNumber \in 0..(MostNew * 3)

BlackBadges == Sum(unread, mentions)

TheTabIsTheSumOfTheBadges == tabNumber = BlackBadges

NoRowMoves ==
  /\ Len(shown) <= Len(order)
  /\ SubSeq(order, 1, Len(shown)) = shown

BackNeverGoesInACircle == goesBack <= 2 * (LongestHistory - 1)
====
