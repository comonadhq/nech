---- MODULE ChatPlace ----
EXTENDS Naturals, Sequences

CONSTANTS Messages

VARIABLES arrived, snapshot, seen, everSeen, position, highest, status, stored, wroteAfterFailure

place == <<arrived, snapshot, seen, everSeen, position, highest>>
sending == <<status, stored, wroteAfterFailure>>
vars == <<place, sending>>

Texts == {1, 2}
Unseen(after) == {m \in (after + 1)..snapshot : m \notin seen}
Limit(after) == IF Unseen(after) = {} THEN snapshot ELSE (CHOOSE m \in Unseen(after) : \A n \in Unseen(after) : m <= n) - 1
Contains(list, item) == \E i \in 1..Len(list) : list[i] = item
Max(a, b) == IF a > b THEN a ELSE b

Init ==
  /\ arrived = 0
  /\ snapshot = 0
  /\ seen = {}
  /\ everSeen = {}
  /\ position = 0
  /\ highest = 0
  /\ status = [t \in Texts |-> "unwritten"]
  /\ stored = <<>>
  /\ wroteAfterFailure = FALSE

MessageArrives ==
  /\ arrived < Messages
  /\ arrived' = arrived + 1
  /\ UNCHANGED <<snapshot, seen, everSeen, position, highest, sending>>

RefreshPage ==
  /\ snapshot' = arrived
  /\ UNCHANGED <<arrived, seen, everSeen, position, highest, sending>>

LookAt(m) ==
  /\ m \in 1..snapshot
  /\ seen' = seen \cup {m}
  /\ everSeen' = everSeen \cup {m}
  /\ UNCHANGED <<arrived, snapshot, position, highest, sending>>

ReloadPage ==
  /\ seen' = {}
  /\ UNCHANGED <<arrived, snapshot, everSeen, position, highest, sending>>

SavePosition ==
  /\ position' = Limit(position)
  /\ highest' = Max(highest, position')
  /\ UNCHANGED <<arrived, snapshot, seen, everSeen, sending>>

WriteText(t) ==
  /\ status[t] = "unwritten"
  /\ \A earlier \in 1..(t - 1) : status[earlier] # "unwritten"
  /\ status' = [status EXCEPT ![t] = "waiting"]
  /\ wroteAfterFailure' = (wroteAfterFailure \/ \E earlier \in 1..(t - 1) : status[earlier] = "failed")
  /\ UNCHANGED <<place, stored>>

IsNext(t) == status[t] = "waiting" /\ \A earlier \in 1..(t - 1) : status[earlier] # "waiting"

SendText(t) ==
  /\ IsNext(t)
  /\ stored' = IF Contains(stored, t) THEN stored ELSE Append(stored, t)
  /\ status' = [status EXCEPT ![t] = "sent"]
  /\ UNCHANGED <<place, wroteAfterFailure>>

FailText(t, isAnswerLost) ==
  /\ IsNext(t)
  /\ stored' = IF isAnswerLost /\ ~Contains(stored, t) THEN Append(stored, t) ELSE stored
  /\ status' = [s \in Texts |-> IF s = t \/ status[s] = "waiting" THEN "failed" ELSE status[s]]
  /\ UNCHANGED <<place, wroteAfterFailure>>

RetryText(t) ==
  /\ status[t] = "failed"
  /\ status' = [s \in Texts |-> IF s <= t /\ status[s] = "failed" THEN "waiting" ELSE status[s]]
  /\ UNCHANGED <<place, stored, wroteAfterFailure>>

Next ==
  \/ MessageArrives
  \/ RefreshPage
  \/ \E m \in 1..Messages : LookAt(m)
  \/ ReloadPage
  \/ SavePosition
  \/ \E t \in Texts : WriteText(t) \/ SendText(t) \/ RetryText(t)
  \/ \E t \in Texts, isAnswerLost \in BOOLEAN : FailText(t, isAnswerLost)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ arrived \in 0..Messages
  /\ snapshot \in 0..arrived
  /\ seen \subseteq 1..Messages
  /\ everSeen \subseteq 1..Messages
  /\ position \in 0..Messages
  /\ highest \in 0..Messages
  /\ status \in [Texts -> {"unwritten", "waiting", "failed", "sent"}]
  /\ stored \in Seq(Texts)
  /\ wroteAfterFailure \in BOOLEAN

PositionNeverPassesUnseen == \A m \in 1..position : m \in everSeen

PositionOnlyGrows == position = highest

EachTextArrivesOnce == \A i, j \in 1..Len(stored) : i # j => stored[i] # stored[j]

WrittenOrderStays == stored = <<2, 1>> => wroteAfterFailure
====
