---- MODULE OnePageRefresh ----
EXTENDS Naturals, Sequences

CONSTANT Changes

VARIABLES data, shown, refreshes, isWanted, text

vars == <<data, shown, refreshes, isWanted, text>>

TypeOK ==
  /\ data \in 0..Changes
  /\ shown \in 0..Changes
  /\ refreshes \in Seq(0..Changes)
  /\ isWanted \in BOOLEAN
  /\ text \in {"none", "typed", "lost"}

Init ==
  /\ data = 0
  /\ shown = 0
  /\ refreshes = <<>>
  /\ isWanted = FALSE
  /\ text = "none"

Write ==
  /\ text = "none"
  /\ text' = "typed"
  /\ UNCHANGED <<data, shown, refreshes, isWanted>>

WishWhileIdle ==
  /\ refreshes = <<>>
  /\ data < Changes
  /\ data' = data + 1
  /\ refreshes' = <<data + 1>>
  /\ UNCHANGED <<shown, isWanted, text>>

WishWhileRunning ==
  /\ refreshes # <<>>
  /\ data < Changes
  /\ data' = data + 1
  /\ refreshes' = refreshes
  /\ isWanted' = TRUE
  /\ UNCHANGED <<shown, text>>

End ==
  /\ refreshes # <<>>
  /\ shown' = Head(refreshes)
  /\ text' = IF Len(refreshes) > 1 THEN "lost" ELSE text
  /\ refreshes' = IF isWanted THEN <<data>> ELSE Tail(refreshes)
  /\ isWanted' = FALSE
  /\ UNCHANGED data

Rest ==
  /\ refreshes = <<>>
  /\ data = Changes
  /\ UNCHANGED vars

Next == Write \/ WishWhileIdle \/ WishWhileRunning \/ End \/ Rest

Spec == Init /\ [][Next]_vars

TheTypedTextStays == text # "lost"

TheLastChangeShows == refreshes = <<>> => shown = data
====
