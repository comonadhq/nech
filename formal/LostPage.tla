---- MODULE LostPage ----
EXTENDS Naturals

CONSTANT Patience

VARIABLES isLive, isScriptLost, sinceLost, sincePress, line

vars == <<isLive, isScriptLost, sinceLost, sincePress, line>>

None == Patience + 1
AfterLoss == 1

TypeOK ==
  /\ isLive \in BOOLEAN
  /\ isScriptLost \in BOOLEAN
  /\ sinceLost \in 0..None
  /\ sincePress \in 0..None
  /\ line \in BOOLEAN

Init ==
  /\ isLive = FALSE
  /\ isScriptLost = FALSE
  /\ sinceLost = None
  /\ sincePress = None
  /\ line = FALSE

LoseAScript ==
  /\ sinceLost' = IF isLive \/ isScriptLost THEN sinceLost ELSE 0
  /\ isScriptLost' = TRUE
  /\ UNCHANGED <<isLive, sincePress, line>>

HoldAPress ==
  /\ ~isLive
  /\ sincePress = None
  /\ sincePress' = 0
  /\ UNCHANGED <<isLive, isScriptLost, sinceLost, line>>

GoLive ==
  /\ ~isLive
  /\ isLive' = TRUE
  /\ line' = FALSE
  /\ UNCHANGED <<isScriptLost, sinceLost, sincePress>>

Later(since) == IF since < Patience THEN since + 1 ELSE since

Wait ==
  /\ sinceLost' = Later(sinceLost)
  /\ sincePress' = Later(sincePress)
  /\ line' = (line \/ (~isLive /\ (sinceLost' \in AfterLoss..Patience \/ sincePress' = Patience)))
  /\ UNCHANGED <<isLive, isScriptLost>>

Next == LoseAScript \/ HoldAPress \/ GoLive \/ Wait

Spec == Init /\ [][Next]_vars

ALivePageHasNoLine == isLive => ~line

ALostPageSaysSo ==
  (~isLive /\ sinceLost \in AfterLoss..Patience) => line

AHeldPressGetsAWord ==
  (~isLive /\ sincePress = Patience) => line
====
