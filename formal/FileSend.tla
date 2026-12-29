---- MODULE FileSend ----
EXTENDS Naturals, FiniteSets

CONSTANTS Files

VARIABLES message, file, copies, named, running, open, isPressed, hasText

vars == <<message, file, copies, named, running, open, isPressed, hasText>>

Places == {"written", "other"}

Init ==
  /\ message = [state |-> "draft", place |-> "none"]
  /\ file = [f \in Files |-> "chosen"]
  /\ copies = [f \in Files |-> 0]
  /\ named = {}
  /\ running = {}
  /\ open = "written"
  /\ isPressed = FALSE
  /\ hasText \in BOOLEAN

OpenOtherChat ==
  /\ open' \in Places
  /\ UNCHANGED <<message, file, copies, named, running, isPressed, hasText>>

PressSend ==
  /\ message.state = "draft"
  /\ message' = [state |-> "sending", place |-> "written"]
  /\ isPressed' = TRUE
  /\ UNCHANGED <<file, copies, named, running, open, hasText>>

StartUpload(f) ==
  /\ message.state = "sending"
  /\ file[f] \in {"chosen", "unknown"}
  /\ running = {}
  /\ running' = {f}
  /\ UNCHANGED <<message, file, copies, named, open, isPressed, hasText>>

EndUpload(f) ==
  /\ f \in running
  /\ running' = running \ {f}
  /\ IF message.state = "deleted"
       THEN file' = [file EXCEPT ![f] = "takenBack"] /\ copies' = [copies EXCEPT ![f] = 0]
       ELSE file' = [file EXCEPT ![f] = "checking"] /\ copies' = [copies EXCEPT ![f] = 1]
  /\ UNCHANGED <<message, named, open, isPressed, hasText>>

LoseAnswer(f, isStored) ==
  /\ f \in running
  /\ running' = running \ {f}
  /\ copies' = [copies EXCEPT ![f] = IF isStored THEN 1 ELSE @]
  /\ IF message.state = "deleted"
       THEN named' = named \cup {f} /\ file' = file /\ message' = message
       ELSE /\ named' = named
            /\ file' = [file EXCEPT ![f] = "unknown"]
            /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<open, isPressed, hasText>>

EndCheck(f, isClean) ==
  /\ file[f] = "checking"
  /\ message.state = "sending"
  /\ file' = [file EXCEPT ![f] = IF isClean THEN "clean" ELSE "refused"]
  /\ UNCHANGED <<message, copies, named, running, open, isPressed, hasText>>

RecheckFiles ==
  /\ message.state = "sending"
  /\ \A f \in Files : file[f] \in {"clean", "leftOut"}
  /\ \E f \in Files : file[f] = "clean"
  /\ file' = [f \in Files |-> IF file[f] = "clean" THEN "checking" ELSE file[f]]
  /\ UNCHANGED <<message, copies, named, running, open, isPressed, hasText>>

FailMessage ==
  /\ message.state = "sending"
  /\ \E f \in Files : file[f] = "refused"
  /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<file, copies, named, running, open, isPressed, hasText>>

StopMessage ==
  /\ message.state = "sending"
  /\ message' = [message EXCEPT !.state = "failed"]
  /\ UNCHANGED <<file, copies, named, running, open, isPressed, hasText>>

RetryMessage ==
  /\ message.state = "failed"
  /\ message' = [message EXCEPT !.state = "sending"]
  /\ file' = [f \in Files |-> IF file[f] = "refused" THEN "chosen" ELSE file[f]]
  /\ copies' = [f \in Files |-> IF file[f] = "refused" THEN 0 ELSE copies[f]]
  /\ UNCHANGED <<named, running, open, isPressed, hasText>>

SendWithout ==
  /\ message.state = "failed"
  /\ \E f \in Files : file[f] = "refused"
  /\ hasText \/ \E f \in Files : file[f] \notin {"refused", "leftOut"}
  /\ message' = [message EXCEPT !.state = "sending"]
  /\ file' = [f \in Files |-> IF file[f] = "refused" THEN "leftOut" ELSE file[f]]
  /\ copies' = [f \in Files |-> IF file[f] = "refused" THEN 0 ELSE copies[f]]
  /\ UNCHANGED <<named, running, open, isPressed, hasText>>

PostMessage ==
  /\ message.state = "sending"
  /\ \A f \in Files : file[f] \in {"clean", "leftOut"}
  /\ message' = [message EXCEPT !.state = "arrived"]
  /\ UNCHANGED <<file, copies, named, running, open, isPressed, hasText>>

DeleteMessage ==
  /\ message.state = "failed"
  /\ message' = [message EXCEPT !.state = "deleted"]
  /\ named' = named \cup {f \in Files : file[f] = "unknown"}
  /\ file' = [f \in Files |-> IF file[f] \in {"checking", "clean", "refused"} THEN "takenBack" ELSE file[f]]
  /\ copies' = [f \in Files |-> IF file[f] \in {"checking", "clean", "refused"} THEN 0 ELSE copies[f]]
  /\ UNCHANGED <<running, open, isPressed, hasText>>

Next ==
  \/ OpenOtherChat
  \/ PressSend
  \/ RecheckFiles
  \/ FailMessage
  \/ StopMessage
  \/ RetryMessage
  \/ SendWithout
  \/ PostMessage
  \/ DeleteMessage
  \/ \E f \in Files : StartUpload(f) \/ EndUpload(f)
  \/ \E f \in Files, isTrue \in BOOLEAN : EndCheck(f, isTrue) \/ LoseAnswer(f, isTrue)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ message.state \in {"draft", "sending", "failed", "arrived", "deleted"}
  /\ message.place \in {"none"} \cup Places
  /\ file \in [Files -> {"chosen", "checking", "clean", "refused", "unknown", "leftOut", "takenBack"}]
  /\ copies \in [Files -> 0..1]
  /\ named \subseteq Files
  /\ running \subseteq Files
  /\ open \in Places
  /\ isPressed \in BOOLEAN
  /\ hasText \in BOOLEAN

NothingLeavesBeforeSend == ~isPressed => running = {} /\ \A f \in Files : copies[f] = 0

OneUploadAtATime == Cardinality(running) <= 1

OnlyCheckedFilesArrive == message.state = "arrived" => \A f \in Files : file[f] \in {"clean", "leftOut"}

DeletedLeavesNoSilentFile == message.state = "deleted" => \A f \in Files : copies[f] = 0 \/ f \in named \cup running

ArrivesWithTextOrFile == message.state = "arrived" => hasText \/ \E f \in Files : file[f] = "clean"

ArrivesWhereWritten == message.state = "arrived" => message.place = "written"
====
