---- MODULE AiToAi ----
EXTENDS Naturals

CONSTANTS Viewers

VARIABLES viewer, page, db, past, inFlight, read, stored, threadRead, thread, basis, shown, written

vars == <<viewer, page, db, past, inFlight, read, stored, threadRead, thread, basis, shown, written>>

Statuses == {"open", "responded", "cancelled", "expired"}
FinalStatuses == Statuses \ {"open"}
Rows == Statuses \cup {"overdue", "none"}
Reads == {"loading", "read", "failed"}
Labels == {"loading", "waiting", "responded", "cancelled", "expired", "no_answer", "not_known"}

Init ==
  /\ viewer \in Viewers
  /\ page = "closed"
  /\ db = "open"
  /\ past = FALSE
  /\ inFlight = "idle"
  /\ read = "loading"
  /\ stored = "none"
  /\ threadRead = "loading"
  /\ thread = "none"
  /\ basis = [read |-> "loading", stored |-> "none", thread |-> "none"]
  /\ shown = "loading"
  /\ written = "nowhere"

OpenPage ==
  /\ page' = IF viewer = "agent_owner" THEN "open" ELSE "not_found"
  /\ UNCHANGED <<viewer, db, past, inFlight, read, stored, threadRead, thread, basis, shown, written>>

PassEnd ==
  /\ ~past
  /\ past' = TRUE
  /\ UNCHANGED <<viewer, page, db, inFlight, read, stored, threadRead, thread, basis, shown, written>>

CloseQuestion(status) ==
  /\ db = "open"
  /\ status \in FinalStatuses
  /\ (status = "expired") = past
  /\ db' = status
  /\ UNCHANGED <<viewer, page, past, inFlight, read, stored, threadRead, thread, basis, shown, written>>

AskForState ==
  /\ page = "open"
  /\ inFlight' \in {IF db = "open" /\ past THEN "overdue" ELSE db, "none"}
  /\ UNCHANGED <<viewer, page, db, past, read, stored, threadRead, thread, basis, shown, written>>

ReceiveState ==
  /\ inFlight # "idle"
  /\ stored' = inFlight
  /\ read' = "read"
  /\ inFlight' = "idle"
  /\ UNCHANGED <<viewer, page, db, past, threadRead, thread, basis, shown, written>>

FailState ==
  /\ inFlight # "idle"
  /\ read' = "failed"
  /\ inFlight' = "idle"
  /\ UNCHANGED <<viewer, page, db, past, stored, threadRead, thread, basis, shown, written>>

ReadThread ==
  /\ page = "open"
  /\ thread' = IF db \in {"responded", "cancelled"} THEN db ELSE "none"
  /\ threadRead' = "read"
  /\ UNCHANGED <<viewer, page, db, past, inFlight, read, stored, basis, shown, written>>

FailThread ==
  /\ page = "open"
  /\ threadRead' = "failed"
  /\ UNCHANGED <<viewer, page, db, past, inFlight, read, stored, thread, basis, shown, written>>

ShowState ==
  /\ page = "open"
  /\ basis' = [read |-> read, stored |-> stored, thread |-> thread]
  /\ shown' =
       IF stored \in FinalStatuses THEN stored
       ELSE IF thread \in FinalStatuses THEN thread
       ELSE IF stored = "overdue" THEN "expired"
       ELSE IF read = "failed" THEN "not_known"
       ELSE IF stored = "open" THEN "waiting"
       ELSE IF read = "loading" \/ threadRead = "loading" THEN "loading"
       ELSE IF threadRead = "failed" THEN "not_known"
       ELSE IF past THEN "no_answer"
       ELSE IF inFlight # "idle" THEN "loading"
       ELSE "not_known"
  /\ UNCHANGED <<viewer, page, db, past, inFlight, read, stored, threadRead, thread, written>>

MessageSide ==
  /\ page = "open"
  /\ written' = "direct_message"
  /\ UNCHANGED <<viewer, page, db, past, inFlight, read, stored, threadRead, thread, basis, shown>>

Next ==
  \/ OpenPage
  \/ PassEnd
  \/ \E status \in FinalStatuses : CloseQuestion(status)
  \/ AskForState
  \/ ReceiveState
  \/ FailState
  \/ ReadThread
  \/ FailThread
  \/ ShowState
  \/ MessageSide

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ viewer \in Viewers
  /\ page \in {"closed", "open", "not_found"}
  /\ db \in Statuses
  /\ past \in BOOLEAN
  /\ inFlight \in Rows \cup {"idle"}
  /\ read \in Reads
  /\ stored \in Rows
  /\ threadRead \in Reads
  /\ thread \in {"none", "responded", "cancelled"}
  /\ shown \in Labels
  /\ written \in {"nowhere", "direct_message", "talk"}

WaitingIsRecorded == shown = "waiting" => basis.stored = "open" /\ basis.read = "read"

FinalFactWins ==
  (basis.stored \in FinalStatuses \/ basis.thread \in FinalStatuses) => shown = db

NoAnswerHasEnded == shown = "no_answer" => ~(db = "open" /\ ~past)

OnlyTheAgentOwnerReads == page = "open" => viewer = "agent_owner"

TheTalkStaysReadOnly == written # "talk"
====
