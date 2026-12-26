---- MODULE ChatBackButton ----
EXTENDS Naturals, Sequences

Threads == {"offer", "invoice"}
Pages == {"home", "chat", "file"}
Layers == {"thread", "picture"}
LongestHistory == 7

VARIABLES history, leftAbove, closedByPress, lostByOpening, stillOpen

vars == <<history, leftAbove, closedByPress, lostByOpening, stillOpen>>

Address(page, thread, picture) ==
  [page |-> page, thread |-> thread, picture |-> picture]
Chat(thread, picture) == Address("chat", thread, picture)
Elsewhere(page) == Address(page, "none", FALSE)

Top == history[Len(history)]
Below == SubSeq(history, 1, Len(history) - 1)
IsInChat == Top.page = "chat"

IsOpen(layer, step) ==
  IF layer = "thread" THEN step.thread /= "none" ELSE step.picture
Without(layer, step) ==
  IF layer = "thread" THEN Chat("none", step.picture) ELSE Chat(step.thread, FALSE)

Init ==
  /\ history = <<Elsewhere("home"), Chat("none", FALSE)>>
  /\ leftAbove = FALSE
  /\ closedByPress = 0
  /\ lostByOpening = FALSE
  /\ stillOpen = FALSE

GoTo(step) ==
  /\ Len(history) < LongestHistory
  /\ history' = Append(history, step)
  /\ closedByPress' = 0
  /\ stillOpen' = FALSE
  /\ UNCHANGED leftAbove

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

Rest ==
  /\ Len(history) = 1
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E thread \in Threads : OpenThread(thread) \/ FollowLink(thread)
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
  /\ leftAbove \in BOOLEAN
  /\ closedByPress \in 0..2
  /\ lostByOpening \in BOOLEAN
  /\ stillOpen \in BOOLEAN

BackKeepsTheChat == ~leftAbove

EachPressDoesSomething ==
  \A step \in 1..(Len(history) - 1) : history[step] /= history[step + 1]

OnePressClosesOneLayer == closedByPress <= 1

APictureKeepsItsThread == ~lostByOpening

CloseEndsTheLayer == ~stillOpen
====
