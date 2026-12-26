---- MODULE ChatBackButton ----
EXTENDS FiniteSets, Naturals, Sequences

Layers == {"thread", "picture"}

VARIABLES history, open, left, closedByPress

vars == <<history, open, left, closedByPress>>

Top == history[Len(history)]
Below == SubSeq(history, 1, Len(history) - 1)
StepsIn(steps) == {steps[i] : i \in 1..Len(steps)}

Init ==
  /\ history = <<"home", "chat">>
  /\ open = {}
  /\ left = FALSE
  /\ closedByPress = 0

OpenThread ==
  /\ ~left
  /\ open = {}
  /\ open' = {"thread"}
  /\ history' = Append(history, "thread")
  /\ closedByPress' = 0
  /\ UNCHANGED left

OpenPicture ==
  /\ ~left
  /\ "picture" \notin open
  /\ open' = open \cup {"picture"}
  /\ history' = Append(history, "picture")
  /\ closedByPress' = 0
  /\ UNCHANGED left

CloseWithButton(layer) ==
  /\ ~left
  /\ layer \in open
  /\ layer = "thread" => "picture" \notin open
  /\ open' = open \ {layer}
  /\ history' = IF Top = layer THEN Below ELSE history
  /\ closedByPress' = 0
  /\ UNCHANGED left

PressBack ==
  /\ ~left
  /\ history' = Below
  /\ left' = (Top = "chat")
  /\ open' = {layer \in open : layer \in StepsIn(Below)}
  /\ closedByPress' = Cardinality(open \ open')

Rest ==
  /\ left
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ OpenThread
  \/ OpenPicture
  \/ \E layer \in Layers : CloseWithButton(layer)
  \/ PressBack

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ Len(history) \in 1..4
  /\ StepsIn(history) \subseteq {"home", "chat"} \cup Layers
  /\ open \subseteq Layers
  /\ left \in BOOLEAN
  /\ closedByPress \in 0..2

BackKeepsTheChat == left => open = {} /\ closedByPress = 0

EachPressDoesSomething == ~left /\ open = {} => Top = "chat"

OnePressClosesOneLayer == closedByPress <= 1
====
