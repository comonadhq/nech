-------------------- MODULE B11Requests --------------------
EXTENDS Naturals

CONSTANTS
  Keys,
  MaxReturns

VARIABLES
  status,
  awaiting,
  rr,
  deadlinePassed,
  archived,
  active,
  returns,
  keyLog,
  lastAction,
  lastActor,
  outcome,
  progressedPastDeadline,
  doubleTerminal,
  replayMismatch

vars == <<
  status,
  awaiting,
  rr,
  deadlinePassed,
  archived,
  active,
  returns,
  keyLog,
  lastAction,
  lastActor,
  outcome,
  progressedPastDeadline,
  doubleTerminal,
  replayMismatch
>>

Participants == {"R", "A"}
Actors == {"R", "A", "W"}
AllActors == {"R", "A", "W", "S"}

Statuses == {
  "requested",
  "accepted",
  "needs_input",
  "submitted",
  "completed",
  "declined",
  "failed",
  "cancelled",
  "expired"
}

Terminal == {"completed", "declined", "failed", "cancelled", "expired"}
Expirable == {"requested", "accepted", "needs_input"}
AwaitingVals == {"none", "requester", "assignee"}

Actions == {
  "create",
  "accept",
  "decline",
  "ask_input",
  "provide_input",
  "respond",
  "complete",
  "return",
  "fail",
  "cancel",
  "expire"
}

ParticipantActions == {
  "accept",
  "decline",
  "ask_input",
  "provide_input",
  "respond",
  "complete",
  "return",
  "fail",
  "cancel"
}

Outcomes == {
  "ok",
  "replayed",
  "request_expired",
  "invalid_transition",
  "conflict",
  "forbidden"
}

NextState(st, act, role, review, aw) ==
  IF st = "requested" /\ act = "accept" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none"]
  ELSE IF st = "requested" /\ act = "decline" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "declined", nextAwaiting |-> "none"]
  ELSE IF st = "requested" /\ act = "ask_input" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "needs_input", nextAwaiting |-> "requester"]
  ELSE IF st = "requested" /\ act = "cancel" /\ role \in {"R", "W"} THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none"]
  ELSE IF st = "requested" /\ act = "expire" /\ role = "S" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none"]
  ELSE IF st = "accepted" /\ act = "ask_input" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "needs_input", nextAwaiting |-> "requester"]
  ELSE IF st = "accepted" /\ act = "ask_input" /\ role = "R" THEN
    [allowed |-> TRUE, nextStatus |-> "needs_input", nextAwaiting |-> "assignee"]
  ELSE IF st = "accepted" /\ act = "respond" /\ role = "A" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "submitted", nextAwaiting |-> "none"]
  ELSE IF st = "accepted" /\ act = "respond" /\ role = "A" /\ ~review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none"]
  ELSE IF st = "accepted" /\ act = "fail" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "failed", nextAwaiting |-> "none"]
  ELSE IF st = "accepted" /\ act = "cancel" /\ role \in {"R", "W"} THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none"]
  ELSE IF st = "accepted" /\ act = "expire" /\ role = "S" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none"]
  ELSE IF st = "needs_input" /\ act = "provide_input" /\ role = "R" /\ aw = "requester" THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none"]
  ELSE IF st = "needs_input" /\ act = "provide_input" /\ role = "A" /\ aw = "assignee" THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none"]
  ELSE IF st = "needs_input" /\ act = "fail" /\ role = "A" THEN
    [allowed |-> TRUE, nextStatus |-> "failed", nextAwaiting |-> "none"]
  ELSE IF st = "needs_input" /\ act = "cancel" /\ role \in {"R", "W"} THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none"]
  ELSE IF st = "needs_input" /\ act = "expire" /\ role = "S" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none"]
  ELSE IF st = "submitted" /\ act = "complete" /\ role = "R" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none"]
  ELSE IF st = "submitted" /\ act = "return" /\ role = "R" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none"]
  ELSE IF st = "submitted" /\ act = "cancel" /\ role \in {"R", "W"} THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none"]
  ELSE
    [allowed |-> FALSE, nextStatus |-> st, nextAwaiting |-> aw]

Init ==
  /\ status = "requested"
  /\ awaiting = "none"
  /\ rr \in BOOLEAN
  /\ deadlinePassed = FALSE
  /\ archived = FALSE
  /\ active = [p \in Participants |-> TRUE]
  /\ returns = 0
  /\ keyLog = [x \in Actors \X Keys |-> "none"]
  /\ lastAction = "create"
  /\ lastActor = "R"
  /\ outcome = "ok"
  /\ progressedPastDeadline = FALSE
  /\ doubleTerminal = FALSE
  /\ replayMismatch = FALSE

ActLazyExpire(r, a, k) ==
  /\ r \in Participants
  /\ a \in ParticipantActions
  /\ k \in Keys
  /\ keyLog[<<r, k>>] = "none"
  /\ active[r]
  /\ status \in Expirable
  /\ deadlinePassed
  /\ status' = "expired"
  /\ awaiting' = "none"
  /\ lastAction' = "expire"
  /\ lastActor' = "S"
  /\ outcome' = "request_expired"
  /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, replayMismatch>>

ActCommit(r, a, k) ==
  /\ r \in Participants
  /\ a \in ParticipantActions
  /\ k \in Keys
  /\ keyLog[<<r, k>>] = "none"
  /\ active[r]
  /\ status # "expired"
  /\ ~(status \in Expirable /\ deadlinePassed)
  /\ ~archived
  /\ (a = "return" => returns < MaxReturns)
  /\ LET tr == NextState(status, a, r, rr, awaiting)
     IN /\ tr.allowed
        /\ status' = tr.nextStatus
        /\ awaiting' = tr.nextAwaiting
        /\ returns' = IF a = "return" THEN returns + 1 ELSE returns
        /\ deadlinePassed' = IF a = "return" THEN FALSE ELSE deadlinePassed
        /\ keyLog' = [keyLog EXCEPT ![<<r, k>>] = "ok"]
        /\ lastAction' = a
        /\ lastActor' = r
        /\ outcome' = "ok"
        /\ progressedPastDeadline' =
             (progressedPastDeadline \/ (deadlinePassed /\ status \in Expirable /\ tr.nextStatus # "expired"))
        /\ doubleTerminal' =
             (doubleTerminal \/ (status \in Terminal /\ tr.nextStatus # status))
  /\ UNCHANGED <<rr, archived, active, replayMismatch>>

Retry(r, k) ==
  /\ r \in Actors
  /\ k \in Keys
  /\ keyLog[<<r, k>>] # "none"
  /\ outcome' = "replayed"
  /\ replayMismatch' = (replayMismatch \/ (keyLog[<<r, k>>] # "ok"))
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal>>

AdminCancel(k) ==
  /\ k \in Keys
  /\ keyLog[<<"W", k>>] = "none"
  /\ IF status = "expired" THEN
       /\ outcome' = "request_expired"
       /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal, replayMismatch>>
     ELSE IF status \in Expirable /\ deadlinePassed THEN
       /\ status' = "expired"
       /\ awaiting' = "none"
       /\ lastAction' = "expire"
       /\ lastActor' = "S"
       /\ outcome' = "request_expired"
       /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, replayMismatch>>
     ELSE
       LET tr == NextState(status, "cancel", "W", rr, awaiting)
       IN IF ~tr.allowed THEN
            /\ outcome' = "invalid_transition"
            /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal, replayMismatch>>
          ELSE
            /\ status' = tr.nextStatus
            /\ awaiting' = tr.nextAwaiting
            /\ keyLog' = [keyLog EXCEPT ![<<"W", k>>] = "ok"]
            /\ lastAction' = "cancel"
            /\ lastActor' = "W"
            /\ outcome' = "ok"
            /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, progressedPastDeadline, doubleTerminal, replayMismatch>>

Tick ==
  /\ ~deadlinePassed
  /\ status \in Expirable
  /\ deadlinePassed' = TRUE
  /\ UNCHANGED <<status, awaiting, rr, archived, active, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, replayMismatch>>

Sweep ==
  /\ deadlinePassed
  /\ status \in Expirable
  /\ status' = "expired"
  /\ awaiting' = "none"
  /\ lastAction' = "expire"
  /\ lastActor' = "S"
  /\ outcome' = "ok"
  /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, replayMismatch>>

Deactivate(p) ==
  /\ p \in Participants
  /\ active[p]
  /\ active' = [active EXCEPT ![p] = FALSE]
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, replayMismatch>>

Archive ==
  /\ ~archived
  /\ archived' = TRUE
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, active, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, replayMismatch>>

StutterTerminal ==
  /\ status \in Terminal
  /\ UNCHANGED vars

Next ==
  \/ \E r \in Participants, a \in ParticipantActions, k \in Keys : ActLazyExpire(r, a, k)
  \/ \E r \in Participants, a \in ParticipantActions, k \in Keys : ActCommit(r, a, k)
  \/ \E r \in Actors, k \in Keys : Retry(r, k)
  \/ \E k \in Keys : AdminCancel(k)
  \/ Tick
  \/ Sweep
  \/ \E p \in Participants : Deactivate(p)
  \/ Archive
  \/ StutterTerminal

Spec ==
  Init /\ [][Next]_vars /\ WF_vars(Tick) /\ WF_vars(Sweep)

TypeOK ==
  /\ status \in Statuses
  /\ awaiting \in AwaitingVals
  /\ rr \in BOOLEAN
  /\ deadlinePassed \in BOOLEAN
  /\ archived \in BOOLEAN
  /\ active \in [Participants -> BOOLEAN]
  /\ returns \in 0..MaxReturns
  /\ keyLog \in [Actors \X Keys -> Outcomes \cup {"none"}]
  /\ lastAction \in Actions
  /\ lastActor \in AllActors
  /\ outcome \in Outcomes
  /\ progressedPastDeadline \in BOOLEAN
  /\ doubleTerminal \in BOOLEAN
  /\ replayMismatch \in BOOLEAN

AwaitingPaired ==
  (status = "needs_input") <=> (awaiting \in {"requester", "assignee"})

SubmittedImpliesReview ==
  (status = "submitted") => rr

ExitExists ==
  (status \notin Terminal) => (status \in Expirable \/ status = "submitted")

NoDoubleTerminal == ~doubleTerminal

NoProgressPastDeadlineInv == ~progressedPastDeadline

ReplayResultMatchesFirst == ~replayMismatch

TerminalAbsorbing ==
  [][(status \in Terminal) => (status' = status)]_vars

OnlyMatrixEdges ==
  [][(status' # status) =>
      (NextState(status, lastAction', lastActor', rr, awaiting).allowed /\
       status' = NextState(status, lastAction', lastActor', rr, awaiting).nextStatus)]_vars

ExpireIsSystemOnly ==
  [][(status' = "expired" /\ status # "expired") =>
      (lastAction' = "expire" /\ lastActor' = "S")]_vars

ReturnOnlyWithReview ==
  [][(lastAction' = "return" /\ status' # status) =>
      (rr /\ status = "submitted" /\ status' = "accepted")]_vars

KeyLogImmutable ==
  [][(\A x \in Actors \X Keys : keyLog[x] # "none" => keyLog'[x] = keyLog[x])]_vars

ExpirableLeaves ==
  (status \in Expirable) ~> (status \notin Expirable)

=============================================================================
