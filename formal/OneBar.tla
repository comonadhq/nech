---- MODULE OneBar ----
EXTENDS Naturals

CONSTANTS ScreenHeight, BarHeight

PagesWithTheirOwnBar == {"home", "work", "people", "chat"}
OtherPages == {"knowledge", "connections"}
Pages == PagesWithTheirOwnBar \cup OtherPages
PagesWithAPane == {"home", "work", "people"}

VARIABLES page, isPhone, isSidebarHidden, isItemOpen, frameBar, pageBar,
          button, shellTop

vars == <<page, isPhone, isSidebarHidden, isItemOpen, frameBar, pageBar,
          button, shellTop>>

Draw(newPage, onPhone, hidden, hasItem) ==
  /\ page' = newPage
  /\ isPhone' = onPhone
  /\ isSidebarHidden' = hidden
  /\ isItemOpen' = hasItem
  /\ frameBar' = (onPhone /\ newPage \notin PagesWithTheirOwnBar)
  /\ pageBar' = (newPage \in PagesWithTheirOwnBar)
  /\ button' = IF ~onPhone THEN "none" ELSE IF hasItem THEN "back" ELSE "menu"
  /\ shellTop' = IF onPhone
                 THEN IF newPage \in PagesWithTheirOwnBar THEN 0 ELSE BarHeight
                 ELSE IF hidden THEN BarHeight ELSE 0

Init ==
  /\ page = "home"
  /\ isPhone = TRUE
  /\ isSidebarHidden = FALSE
  /\ isItemOpen = FALSE
  /\ frameBar = FALSE
  /\ pageBar = TRUE
  /\ button = "menu"
  /\ shellTop = 0

OpenPage == \E next \in Pages : Draw(next, isPhone, isSidebarHidden, FALSE)

ChangeTheWidth ==
  \E onPhone \in BOOLEAN : Draw(page, onPhone, isSidebarHidden, isItemOpen)

HideOrShowTheSidebar ==
  /\ ~isPhone
  /\ Draw(page, isPhone, ~isSidebarHidden, isItemOpen)

OpenOrCloseAnItem ==
  /\ page \in PagesWithAPane
  /\ Draw(page, isPhone, isSidebarHidden, ~isItemOpen)

Next == OpenPage \/ ChangeTheWidth \/ HideOrShowTheSidebar \/ OpenOrCloseAnItem

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ page \in Pages
  /\ {isPhone, isSidebarHidden, isItemOpen, frameBar, pageBar} \subseteq BOOLEAN
  /\ button \in {"none", "menu", "back"}
  /\ shellTop \in {0, BarHeight}

APhoneHasOneBar == isPhone => (frameBar # pageBar)

APhoneAlwaysHasAWayOut ==
  isPhone => button = (IF isItemOpen THEN "back" ELSE "menu")

BarsAboveThePage ==
  (IF frameBar THEN BarHeight ELSE 0)
    + (IF ~isPhone /\ isSidebarHidden THEN BarHeight ELSE 0)

ThePageEndsAtTheLowerEdge ==
  BarsAboveThePage + (ScreenHeight - shellTop) = ScreenHeight
====
