---- MODULE OneBar ----
EXTENDS Naturals

CONSTANTS ScreenHeight, BarHeight, TabsHeight, TopInset, BottomInset

PagesWithTabs == {"home", "chats", "work", "people", "more"}
PagesWithTheirOwnBar == PagesWithTabs \cup {"chat", "settings", "governance"}
OtherPages == {"memory", "knowledge", "artefacts", "connections", "communications",
               "adapters", "billing", "activity", "talk"}
ChatPages == {"chat", "talk"}
Widths == {"phone", "wide phone", "desktop"}
Pages == PagesWithTheirOwnBar \cup OtherPages
PagesWithAPane == {"home", "work", "people"}

VARIABLES page, width, isLow, isSidebarHidden, isItemOpen, frameBar,
          pageBar, tabs, button, shellTop, shellBottom

vars == <<page, width, isLow, isSidebarHidden, isItemOpen, frameBar,
          pageBar, tabs, button, shellTop, shellBottom>>

Covers(newWidth, hasItem) == hasItem /\ newWidth = "phone"

HasTabs(newPage, newWidth, low, hasItem) ==
  /\ newPage \in PagesWithTabs
  /\ newWidth # "desktop"
  /\ ~low
  /\ ~Covers(newWidth, hasItem)

OwnFoot(newPage, newWidth, low, hasItem) ==
  newPage = "chat" \/ (newPage \in PagesWithTabs /\ ~low /\ Covers(newWidth, hasItem))

Draw(newPage, newWidth, low, hidden, hasItem) ==
  /\ page' = newPage
  /\ width' = newWidth
  /\ isLow' = low
  /\ isSidebarHidden' = hidden
  /\ isItemOpen' = hasItem
  /\ frameBar' = (newWidth # "desktop" /\ newPage \notin PagesWithTheirOwnBar)
  /\ pageBar' = (newPage \in PagesWithTheirOwnBar)
  /\ tabs' = HasTabs(newPage, newWidth, low, hasItem)
  /\ button' = IF newWidth = "desktop" THEN "none"
               ELSE IF newPage \in ChatPages THEN "chats"
               ELSE IF Covers(newWidth, hasItem) THEN "back"
               ELSE IF newPage \in PagesWithTabs /\ ~low THEN "none"
               ELSE IF newPage \in PagesWithTabs THEN "more"
               ELSE "back"
  /\ shellTop' = TopInset + (IF newWidth # "desktop"
                 THEN IF newPage \in PagesWithTheirOwnBar THEN 0 ELSE BarHeight
                 ELSE IF hidden THEN BarHeight ELSE 0)
  /\ shellBottom' = IF HasTabs(newPage, newWidth, low, hasItem)
                    THEN TabsHeight + BottomInset
                    ELSE IF OwnFoot(newPage, newWidth, low, hasItem)
                         THEN 0 ELSE BottomInset

Init ==
  /\ page = "home"
  /\ width = "phone"
  /\ isLow = FALSE
  /\ isSidebarHidden = FALSE
  /\ isItemOpen = FALSE
  /\ frameBar = FALSE
  /\ pageBar = TRUE
  /\ tabs = TRUE
  /\ button = "none"
  /\ shellTop = TopInset
  /\ shellBottom = TabsHeight + BottomInset

OpenPage ==
  \E next \in Pages : Draw(next, width, isLow, isSidebarHidden, FALSE)

ChangeTheWidth ==
  \E next \in Widths : Draw(page, next, isLow, isSidebarHidden, isItemOpen)

ChangeTheHeight ==
  Draw(page, width, ~isLow, isSidebarHidden, isItemOpen)

HideOrShowTheSidebar ==
  /\ width = "desktop"
  /\ Draw(page, width, isLow, ~isSidebarHidden, isItemOpen)

OpenOrCloseAnItem ==
  /\ page \in PagesWithAPane
  /\ Draw(page, width, isLow, isSidebarHidden, ~isItemOpen)

Next == OpenPage \/ ChangeTheWidth \/ HideOrShowTheSidebar \/ OpenOrCloseAnItem
          \/ ChangeTheHeight

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ page \in Pages
  /\ width \in Widths
  /\ {isLow, isSidebarHidden, isItemOpen, frameBar, pageBar, tabs}
       \subseteq BOOLEAN
  /\ button \in {"none", "more", "back", "chats"}
  /\ shellTop \in {TopInset, TopInset + BarHeight}
  /\ shellBottom \in {0, BottomInset, TabsHeight + BottomInset}

APhoneHasOneBar == width # "desktop" => (frameBar # pageBar)

APhoneAlwaysHasAWayOut ==
  width # "desktop" => (tabs # (button # "none"))

APhoneLeavesTheSection ==
  /\ (width # "desktop" /\ page \notin (PagesWithTabs \cup ChatPages)) => button = "back"
  /\ (width # "desktop" /\ page \in ChatPages) => button = "chats"
  /\ (width # "desktop" /\ page \in PagesWithTabs /\ ~Covers(width, isItemOpen))
     => (IF isLow THEN button = "more" ELSE tabs)

BarsAboveThePage ==
  (IF frameBar THEN BarHeight ELSE 0)
    + (IF width = "desktop" /\ isSidebarHidden THEN BarHeight ELSE 0)

BelowThePage ==
  IF tabs THEN TabsHeight + BottomInset
  ELSE IF OwnFoot(page, width, isLow, isItemOpen) THEN 0 ELSE BottomInset

ThePageEndsAtTheLowerEdge ==
  TopInset + BarsAboveThePage + (ScreenHeight - shellTop - shellBottom) + BelowThePage
    = ScreenHeight
====
