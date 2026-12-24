---- MODULE AiToAi ----
EXTENDS Naturals

CONSTANTS Viewers

VARIABLES viewer, page, db, inFlight, stored, thread, basis, shown, written

vars == <<viewer, page, db, inFlight, stored, thread, basis, shown, written>>

Statuses == {"open", "responded", "cancelled", "expired"}
FinalStatuses == Statuses \ {"open"}
Labels == {"loading", "waiting", "responded", "cancelled", "expired", "not_known"}

Init ==
  /\ viewer \in Viewers
  /\ page = "closed"
  /\ db = "open"
  /\ inFlight = "none"
  /\ stored = "none"
  /\ thread = "none"
  /\ basis = [stored |-> "none", thread |-> "none"]
  /\ shown = "loading"
  /\ written = "nowhere"

OpenPage ==
  /\ page' = IF viewer = "agent_owner" THEN "open" ELSE "not_found"
  /\ UNCHANGED <<viewer, db, inFlight, stored, thread, basis, shown, written>>

CloseQuestion(status) ==
  /\ db = "open"
  /\ status \in FinalStatuses
  /\ db' = status
  /\ UNCHANGED <<viewer, page, inFlight, stored, thread, basis, shown, written>>

AskForState ==
  /\ page = "open"
  /\ inFlight' = db
  /\ UNCHANGED <<viewer, page, db, stored, thread, basis, shown, written>>

ReceiveState ==
  /\ inFlight # "none"
  /\ stored' = inFlight
  /\ inFlight' = "none"
  /\ UNCHANGED <<viewer, page, db, thread, basis, shown, written>>

ReadThread ==
  /\ page = "open"
  /\ thread' = IF db \in {"responded", "cancelled"} THEN db ELSE "no_reply"
  /\ UNCHANGED <<viewer, page, db, inFlight, stored, basis, shown, written>>

ShowState ==
  /\ page = "open"
  /\ basis' = [stored |-> stored, thread |-> thread]
  /\ shown' =
       CASE stored \in FinalStatuses -> stored
         [] stored \notin FinalStatuses /\ thread \in FinalStatuses -> thread
         [] stored = "open" /\ thread \notin FinalStatuses -> "waiting"
         [] stored = "none" /\ thread \notin FinalStatuses -> "not_known"
  /\ UNCHANGED <<viewer, page, db, inFlight, stored, thread, written>>

MessageSide ==
  /\ page = "open"
  /\ written' = "direct_message"
  /\ UNCHANGED <<viewer, page, db, inFlight, stored, thread, basis, shown>>

Next ==
  \/ OpenPage
  \/ \E status \in FinalStatuses : CloseQuestion(status)
  \/ AskForState
  \/ ReceiveState
  \/ ReadThread
  \/ ShowState
  \/ MessageSide

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ viewer \in Viewers
  /\ page \in {"closed", "open", "not_found"}
  /\ db \in Statuses
  /\ inFlight \in Statuses \cup {"none"}
  /\ stored \in Statuses \cup {"none"}
  /\ thread \in {"none", "no_reply", "responded", "cancelled"}
  /\ shown \in Labels
  /\ written \in {"nowhere", "direct_message", "talk"}

WaitingIsRecorded == shown = "waiting" => basis.stored = "open"

FinalFactWins ==
  (basis.stored \in FinalStatuses \/ basis.thread \in FinalStatuses) => shown = db

OnlyTheAgentOwnerReads == page = "open" => viewer = "agent_owner"

TheTalkStaysReadOnly == written # "talk"
====
