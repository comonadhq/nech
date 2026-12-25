---- MODULE FileSend ----
EXTENDS Naturals, FiniteSets

CONSTANTS Files

VARIABLES message, file, copies, running, open, isPressed

vars == <<message, file, copies, running, open, isPressed>>

Places == {"written", "other"}

Init ==
  /\ message = [state |-> "draft", place |-> "none"]
  /\ file = [f \in Files |-> "chosen"]
  /\ copies = [f \in Files |-> 0]
  /\ running = {}
  /\ open = "written"
  /\ isPressed = FALSE

OpenOtherChat ==
  /\ open' \in Places
  /\ UNCHANGED <<message, file, copies, running, isPressed>>

PressSend ==
  /\ message.state = "draft"
  /\ message' = [state |-> "sending", place |-> "written"]
  /\ isPressed' = TRUE
  /\ UNCHANGED <<file, copies, running, open>>

StartUpload(f) ==
  /\ message.state = "sending"
  /\ file[f] = "chosen"
  /\ running = {}
  /\ running' = {f}
  /\ UNCHANGED <<message, file, copies, open, isPressed>>

EndUpload(f) ==
  /\ f \in running
  /\ running' = running \ {f}
  /\ IF message.state = "deleted"
       THEN file' = [file EXCEPT ![f] = "takenBack"] /\ copies' = copies
       ELSE file' = [file EXCEPT ![f] = "checking"] /\ copies' = [copies EXCEPT ![f] = 1]
  /\ UNCHANGED <<message, open, isPressed>>

LoseAnswer(f) ==
  /\ f \in running
  /\ message.state # "deleted"
  /\ running' = running \ {f}
  /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<file, copies, open, isPressed>>

EndCheck(f, isClean) ==
  /\ file[f] = "checking"
  /\ message.state = "sending"
  /\ file' = [file EXCEPT ![f] = IF isClean THEN "clean" ELSE "refused"]
  /\ UNCHANGED <<message, copies, running, open, isPressed>>

FailMessage ==
  /\ message.state = "sending"
  /\ \E f \in Files : file[f] = "refused"
  /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<file, copies, running, open, isPressed>>

StopMessage ==
  /\ message.state = "sending"
  /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<file, copies, running, open, isPressed>>

RetryMessage ==
  /\ message.state = "failed"
  /\ message' = [message EXCEPT !.state = "sending"]
  /\ file' = [f \in Files |-> IF file[f] = "refused" THEN "chosen" ELSE file[f]]
  /\ copies' = [f \in Files |-> IF file[f] = "refused" THEN 0 ELSE copies[f]]
  /\ UNCHANGED <<running, open, isPressed>>

SendWithout ==
  /\ message.state = "failed"
  /\ \E f \in Files : file[f] = "refused"
  /\ message' = [message EXCEPT !.state = "sending"]
  /\ file' = [f \in Files |-> IF file[f] = "refused" THEN "leftOut" ELSE file[f]]
  /\ copies' = [f \in Files |-> IF file[f] = "refused" THEN 0 ELSE copies[f]]
  /\ UNCHANGED <<running, open, isPressed>>

PostMessage ==
  /\ message.state = "sending"
  /\ \A f \in Files : file[f] \in {"clean", "leftOut"}
  /\ message' = [message EXCEPT !.state = "arrived"]
  /\ UNCHANGED <<file, copies, running, open, isPressed>>

DeleteMessage ==
  /\ message.state = "failed"
  /\ message' = [message EXCEPT !.state = "deleted"]
  /\ file' = [f \in Files |-> IF copies[f] = 1 THEN "takenBack" ELSE file[f]]
  /\ copies' = [f \in Files |-> 0]
  /\ UNCHANGED <<running, open, isPressed>>

Next ==
  \/ OpenOtherChat
  \/ PressSend
  \/ FailMessage
  \/ StopMessage
  \/ RetryMessage
  \/ SendWithout
  \/ PostMessage
  \/ DeleteMessage
  \/ \E f \in Files : StartUpload(f) \/ EndUpload(f) \/ LoseAnswer(f)
  \/ \E f \in Files, isClean \in BOOLEAN : EndCheck(f, isClean)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ message.state \in {"draft", "sending", "failed", "arrived", "deleted"}
  /\ message.place \in {"none"} \cup Places
  /\ file \in [Files -> {"chosen", "checking", "clean", "refused", "leftOut", "takenBack"}]
  /\ copies \in [Files -> 0..1]
  /\ running \subseteq Files
  /\ open \in Places
  /\ isPressed \in BOOLEAN

NothingLeavesBeforeSend == ~isPressed => running = {} /\ \A f \in Files : copies[f] = 0

OneUploadAtATime == Cardinality(running) <= 1

OnlyCheckedFilesArrive == message.state = "arrived" => \A f \in Files : file[f] \in {"clean", "leftOut"}

DeletedLeavesNoFile == message.state = "deleted" => \A f \in Files : copies[f] = 0

ArrivesWhereWritten == message.state = "arrived" => message.place = "written"
====
