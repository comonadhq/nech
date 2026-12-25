---- MODULE ListParts ----
EXTENDS Naturals

CONSTANTS Rows, Drawn

VARIABLES page, openRow, focus, hasNotice, noticePlace, rowHeight, columnPlace

vars ==
  <<page, openRow, focus, hasNotice, noticePlace, rowHeight, columnPlace>>

Pages == {"phone", "laptop", "desktop"}
NoRow == 0

IsPaneOpen == openRow # NoRow

PanePlace ==
  IF ~IsPaneOpen THEN "none"
  ELSE CASE page = "phone" -> "full"
         [] page = "laptop" -> "over"
         [] page = "desktop" -> "beside"

IsListShown == PanePlace # "full"

HeightOn(size) == IF size = "phone" THEN 64 ELSE 36

ListWidth(size, row) ==
  CASE size = "phone" -> 390
    [] size = "laptop" -> 836
    [] size = "desktop" -> IF row = NoRow THEN 1176 ELSE 756

ColumnsAt(width) ==
  IF width >= 960 THEN "wide" ELSE IF width >= 736 THEN "medium" ELSE "compact"

NoticeAt(size, row) ==
  IF size = "phone" /\ row # NoRow THEN "above the foot" ELSE "edge of the list"

Init ==
  /\ page \in Pages
  /\ openRow = NoRow
  /\ focus = "none"
  /\ hasNotice = FALSE
  /\ noticePlace = NoticeAt(page, NoRow)
  /\ rowHeight = HeightOn(page)
  /\ columnPlace = [part \in Drawn |-> ColumnsAt(ListWidth(page, NoRow))]

FocusAfter(size, row) ==
  IF focus = "list" /\ size = "phone" /\ row # NoRow THEN "none" ELSE focus

Resize(size) ==
  /\ size # page
  /\ page' = size
  /\ focus' = FocusAfter(size, openRow)
  /\ noticePlace' = NoticeAt(size, openRow)
  /\ rowHeight' = HeightOn(size)
  /\ columnPlace' = [part \in Drawn |-> ColumnsAt(ListWidth(size, openRow))]
  /\ UNCHANGED <<openRow, hasNotice>>

OpenItem(row) ==
  /\ IsListShown
  /\ openRow' = row
  /\ focus' = "pane"
  /\ noticePlace' = NoticeAt(page, row)
  /\ rowHeight' = HeightOn(page)
  /\ columnPlace' = [part \in Drawn |-> ColumnsAt(ListWidth(page, row))]
  /\ UNCHANGED <<page, hasNotice>>

CloseItem ==
  /\ IsPaneOpen
  /\ openRow' = NoRow
  /\ focus' = "list"
  /\ noticePlace' = NoticeAt(page, NoRow)
  /\ rowHeight' = HeightOn(page)
  /\ columnPlace' = [part \in Drawn |-> ColumnsAt(ListWidth(page, NoRow))]
  /\ UNCHANGED <<page, hasNotice>>

FocusList ==
  /\ IsListShown
  /\ focus' = "list"
  /\ UNCHANGED <<page, openRow, hasNotice, noticePlace, rowHeight, columnPlace>>

SetNotice(isShown) ==
  /\ hasNotice' = isShown
  /\ UNCHANGED <<page, openRow, focus, noticePlace, rowHeight, columnPlace>>

Rest == UNCHANGED vars

Next ==
  \/ \E size \in Pages : Resize(size)
  \/ \E row \in Rows : OpenItem(row)
  \/ CloseItem
  \/ FocusList
  \/ \E isShown \in BOOLEAN : SetNotice(isShown)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ page \in Pages
  /\ openRow \in Rows \cup {NoRow}
  /\ focus \in {"none", "list", "pane"}
  /\ hasNotice \in BOOLEAN
  /\ noticePlace \in {"edge of the list", "above the foot"}
  /\ rowHeight \in {36, 64}
  /\ columnPlace \in [Drawn -> {"wide", "medium", "compact"}]

RowKeepsItsHeight == rowHeight = HeightOn(page)

ColumnsAgree ==
  \A part \in Drawn : columnPlace[part] = ColumnsAt(ListWidth(page, openRow))

FocusIsVisible == focus = "list" => IsListShown

NoticeLeavesTheFoot ==
  (hasNotice /\ PanePlace = "full") => noticePlace = "above the foot"
====
