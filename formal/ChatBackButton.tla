---- MODULE ChatBackButton ----
EXTENDS Naturals, Sequences

Threads == {"offer", "invoice"}
Pages == {"home", "chat", "file"}
Layers == {"thread", "picture"}
LongestHistory == 6
Loads == 1..2

VARIABLES history, leftAbove, closedByPress, lostByOpening, stillOpen, textLost

vars == <<history, leftAbove, closedByPress, lostByOpening, stillOpen, textLost>>

Address(page, thread, picture, load) ==
  [page |-> page, thread |-> thread, picture |-> picture, load |-> load]

Top == history[Len(history)]
Chat(thread, picture) == Address("chat", thread, picture, Top.load)
Elsewhere(page) == Address(page, "none", FALSE, Top.load)
Below == SubSeq(history, 1, Len(history) - 1)
IsInChat == Top.page = "chat"

IsOpen(layer, step) ==
  IF layer = "thread" THEN step.thread /= "none" ELSE step.picture
Without(layer, step) ==
  IF layer = "thread" THEN Chat("none", step.picture) ELSE Chat(step.thread, FALSE)

Init ==
  /\ history = <<Address("home", "none", FALSE, 1), Address("chat", "none", FALSE, 1)>>
  /\ leftAbove = FALSE
  /\ closedByPress = 0
  /\ lostByOpening = FALSE
  /\ stillOpen = FALSE
  /\ textLost = FALSE

GoTo(step) ==
  /\ Len(history) < LongestHistory
  /\ history' = Append(history, step)
  /\ closedByPress' = 0
  /\ stillOpen' = FALSE
  /\ UNCHANGED <<leftAbove, textLost>>

OpenThread(thread) ==
  /\ IsInChat
  /\ Top.thread = "none"
  /\ ~Top.picture
  /\ GoTo(Chat(thread, FALSE))
  /\ lostByOpening' = FALSE

FollowLink(thread) ==
  /\ IsInChat
  /\ Top.thread /= thread
  /\ ~Top.picture
  /\ GoTo(Chat(thread, FALSE))
  /\ lostByOpening' = FALSE

EnterAddress(thread) ==
  /\ IsInChat
  /\ Top.load + 1 \in Loads
  /\ GoTo(Address("chat", thread, FALSE, Top.load + 1))
  /\ lostByOpening' = FALSE

OpenPicture ==
  /\ IsInChat
  /\ ~Top.picture
  /\ GoTo(Chat(Top.thread, TRUE))
  /\ lostByOpening' = (history'[Len(history')].thread /= Top.thread)

GoToFile ==
  /\ IsInChat
  /\ Top.picture
  /\ GoTo(Elsewhere("file"))
  /\ lostByOpening' = FALSE

IsWayBack(layer, steps) ==
  /\ history[Len(history) - steps] = Without(layer, Top)
  /\ \A between \in 1..(steps - 1) :
       LET step == history[Len(history) - between]
       IN step.page = "chat" /\ IsOpen(layer, step)

WaysBack(layer) == {steps \in 1..(Len(history) - 1) : IsWayBack(layer, steps)}

CloseWithButton(layer) ==
  /\ IsInChat
  /\ IsOpen(layer, Top)
  /\ layer = "thread" => ~Top.picture
  /\ history' =
       IF WaysBack(layer) = {}
       THEN Append(Below, Without(layer, Top))
       ELSE SubSeq(history, 1, Len(history) - (CHOOSE steps \in WaysBack(layer) : TRUE))
  /\ stillOpen' = IsOpen(layer, history'[Len(history')])
  /\ textLost' = (history'[Len(history')].load /= Top.load)
  /\ closedByPress' = 0
  /\ lostByOpening' = FALSE
  /\ UNCHANGED leftAbove

PressBack ==
  /\ Len(history) > 1
  /\ LET next == history[Len(history) - 1]
         closed(layer) == IsOpen(layer, Top) /\ Without(layer, Top) /= Top
                          /\ (IF layer = "thread" THEN next.thread /= Top.thread ELSE ~next.picture)
     IN /\ history' = Below
        /\ leftAbove' = (leftAbove \/ (IsInChat /\ next.page = "home" /\ \E layer \in Layers : IsOpen(layer, Top)))
        /\ closedByPress' = IF IsInChat
                            THEN (IF closed("thread") THEN 1 ELSE 0) + (IF closed("picture") THEN 1 ELSE 0)
                            ELSE 0
  /\ lostByOpening' = FALSE
  /\ stillOpen' = FALSE
  /\ UNCHANGED textLost

Rest ==
  /\ Len(history) = 1
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E thread \in Threads : OpenThread(thread) \/ FollowLink(thread) \/ EnterAddress(thread)
  \/ OpenPicture
  \/ \E layer \in Layers : CloseWithButton(layer)
  \/ GoToFile
  \/ PressBack

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ \A step \in 1..Len(history) :
       /\ history[step].page \in Pages
       /\ history[step].thread \in Threads \cup {"none"}
       /\ history[step].picture \in BOOLEAN
       /\ history[step].load \in Loads
  /\ leftAbove \in BOOLEAN
  /\ closedByPress \in 0..2
  /\ lostByOpening \in BOOLEAN
  /\ stillOpen \in BOOLEAN
  /\ textLost \in BOOLEAN

BackKeepsTheChat == ~leftAbove

EachPressDoesSomething ==
  \A step \in 1..(Len(history) - 1) : history[step] /= history[step + 1]

OnePressClosesOneLayer == closedByPress <= 1

APictureKeepsItsThread == ~lostByOpening

CloseEndsTheLayer == ~stillOpen

CloseKeepsTheText == ~textLost
====
