---- MODULE ChatBackButton ----
EXTENDS FiniteSets, Naturals, Sequences

Layers == {"thread", "picture"}
Pages == {"home", "chat", "file"}

VARIABLES history, leftAbove, closedByPress, lostByOpening

vars == <<history, leftAbove, closedByPress, lostByOpening>>

Address(page, layers) == [page |-> page, layers |-> layers]
Top == history[Len(history)]
Below == SubSeq(history, 1, Len(history) - 1)
IsInChat == Top.page = "chat"

Init ==
  /\ history = <<Address("home", {}), Address("chat", {})>>
  /\ leftAbove = {}
  /\ closedByPress = 0
  /\ lostByOpening = {}

Open(layer) ==
  /\ IsInChat
  /\ layer \notin Top.layers
  /\ layer = "thread" => Top.layers = {}
  /\ history' = Append(history, Address("chat", Top.layers \cup {layer}))
  /\ lostByOpening' = Top.layers \ (history'[Len(history')]).layers
  /\ closedByPress' = 0
  /\ UNCHANGED leftAbove

CloseWithButton(layer) ==
  /\ IsInChat
  /\ layer \in Top.layers
  /\ layer = "thread" => "picture" \notin Top.layers
  /\ LET without == Address("chat", Top.layers \ {layer})
         isBelow == Len(history) > 1 /\ history[Len(history) - 1] = without
     IN history' = IF isBelow THEN Below ELSE Append(Below, without)
  /\ closedByPress' = 0
  /\ lostByOpening' = {}
  /\ UNCHANGED leftAbove

GoToFile ==
  /\ IsInChat
  /\ "picture" \in Top.layers
  /\ history' = Append(history, Address("file", {}))
  /\ closedByPress' = 0
  /\ lostByOpening' = {}
  /\ UNCHANGED leftAbove

PressBack ==
  /\ Len(history) > 1
  /\ history' = Below
  /\ leftAbove' = IF IsInChat /\ history[Len(history) - 1].page = "home" THEN Top.layers ELSE leftAbove
  /\ closedByPress' = IF IsInChat THEN Cardinality(Top.layers \ history[Len(history) - 1].layers) ELSE 0
  /\ lostByOpening' = {}

Rest ==
  /\ Len(history) = 1
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E layer \in Layers : Open(layer) \/ CloseWithButton(layer)
  \/ GoToFile
  \/ PressBack

Spec == Init /\ [][Next]_vars

ShortHistory == Len(history) <= 7

TypeOK ==
  /\ \A step \in 1..Len(history) :
       /\ history[step].page \in Pages
       /\ history[step].layers \subseteq Layers
  /\ leftAbove \subseteq Layers
  /\ closedByPress \in 0..2
  /\ lostByOpening \subseteq Layers

BackKeepsTheChat == leftAbove = {}

EachPressDoesSomething ==
  \A step \in 1..(Len(history) - 1) : history[step] /= history[step + 1]

OnePressClosesOneLayer == closedByPress <= 1

APictureKeepsItsThread == lostByOpening = {}
====
