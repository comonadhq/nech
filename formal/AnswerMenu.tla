---- MODULE AnswerMenu ----
EXTENDS Naturals

CONSTANTS Items

VARIABLES item, text, seen, isReady, isSending, menu, sent

vars == <<item, text, seen, isReady, isSending, menu, sent>>

Closed == 0
Nothing == 0
Texts == {1, 2}
Ways == {"row", "menu"}
Decision(way, kind) ==
  [item |-> item, kind |-> kind, way |-> way, text |-> text, seen |-> seen,
   menuOf |-> menu]

Init ==
  /\ item = 1
  /\ text = 1
  /\ seen = Nothing
  /\ isReady = FALSE
  /\ isSending = FALSE
  /\ menu = Closed
  /\ sent = {}

SeeTheEnd ==
  /\ seen' = text
  /\ UNCHANGED <<item, text, isReady, isSending, menu, sent>>

TheButtonsWork ==
  /\ isReady' = TRUE
  /\ UNCHANGED <<item, text, seen, isSending, menu, sent>>

OpenMenu ==
  /\ menu' = item
  /\ UNCHANGED <<item, text, seen, isReady, isSending, sent>>

LeaveMenu ==
  /\ menu # Closed
  /\ menu' = Closed
  /\ UNCHANGED <<item, text, seen, isReady, isSending, sent>>

ChangeText ==
  /\ menu = item
  /\ ~isSending
  /\ menu' = Closed
  /\ text' \in Texts \ {text}
  /\ UNCHANGED <<item, seen, isReady, isSending, sent>>

Send(way) ==
  /\ way = "menu" => menu = item
  /\ seen = text
  /\ isReady
  /\ ~isSending
  /\ sent' = sent \cup {Decision(way, "send")}
  /\ isSending' = TRUE
  /\ menu' = Closed
  /\ UNCHANGED <<item, text, seen, isReady>>

Refuse ==
  /\ isReady
  /\ ~isSending
  /\ sent' = sent \cup {Decision("row", "refuse")}
  /\ isSending' = TRUE
  /\ menu' = Closed
  /\ UNCHANGED <<item, text, seen, isReady>>

TheNextTextOpens ==
  /\ isSending
  /\ item < Items
  /\ item' = item + 1
  /\ text' = 1
  /\ seen' = Nothing
  /\ isReady' = FALSE
  /\ isSending' = FALSE
  /\ menu' = Closed
  /\ UNCHANGED sent

NothingMoreHappens ==
  /\ isSending
  /\ item = Items
  /\ UNCHANGED vars

Next ==
  \/ SeeTheEnd
  \/ TheButtonsWork
  \/ OpenMenu
  \/ LeaveMenu
  \/ ChangeText
  \/ \E way \in Ways : Send(way)
  \/ Refuse
  \/ TheNextTextOpens
  \/ NothingMoreHappens

Spec == Init /\ [][Next]_vars

NoTextGoesOutUnseen ==
  \A one \in sent : one.kind = "send" => one.seen = one.text

ATextGetsOneDecision ==
  \A one, other \in sent : one.item = other.item => one = other

AMenuDecidesForItsText ==
  \A one \in sent : one.way = "menu" => one.menuOf = one.item

AMenuClosesWithItsText ==
  menu \in {Closed, item}
====
