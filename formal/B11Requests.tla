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
  lastReplayActor,
  lastReplayKey,
  lastReplayStatus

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
  lastReplayActor,
  lastReplayKey,
  lastReplayStatus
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

Counterpart(p) == IF p = "R" THEN "A" ELSE "R"

RoleAllowedForAction(role, act) ==
  CASE act \in {"accept", "decline", "ask_input", "respond", "fail"} -> role = "A"
    [] act \in {"provide_input", "complete", "return"} -> role = "R"
    [] act = "cancel" -> role \in {"R", "W"}
    [] act = "expire" -> role = "S"
    [] OTHER -> FALSE

NextState(st, act, role, review, aw) ==
  IF ~RoleAllowedForAction(role, act) THEN
    [allowed |-> FALSE, nextStatus |-> st, nextAwaiting |-> aw, needsCounterpart |-> FALSE]
  ELSE IF (st = "needs_input") # (aw # "none") THEN
    [allowed |-> FALSE, nextStatus |-> st, nextAwaiting |-> aw, needsCounterpart |-> FALSE]
  ELSE IF st = "submitted" /\ ~review THEN
    [allowed |-> FALSE, nextStatus |-> st, nextAwaiting |-> aw, needsCounterpart |-> FALSE]
  ELSE IF st = "requested" /\ act = "accept" THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none", needsCounterpart |-> TRUE]
  ELSE IF st = "requested" /\ act = "decline" THEN
    [allowed |-> TRUE, nextStatus |-> "declined", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "requested" /\ act = "respond" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "submitted", nextAwaiting |-> "none", needsCounterpart |-> TRUE]
  ELSE IF st = "requested" /\ act = "respond" /\ ~review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "requested" /\ act = "cancel" THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "requested" /\ act = "expire" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "accepted" /\ act = "ask_input" THEN
    [allowed |-> TRUE, nextStatus |-> "needs_input", nextAwaiting |-> "requester", needsCounterpart |-> TRUE]
  ELSE IF st = "accepted" /\ act = "respond" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "submitted", nextAwaiting |-> "none", needsCounterpart |-> TRUE]
  ELSE IF st = "accepted" /\ act = "respond" /\ ~review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "accepted" /\ act = "fail" THEN
    [allowed |-> TRUE, nextStatus |-> "failed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "accepted" /\ act = "cancel" THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "accepted" /\ act = "expire" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "needs_input" /\ act = "provide_input" /\ aw = "requester" THEN
    [allowed |-> TRUE, nextStatus |-> "accepted", nextAwaiting |-> "none", needsCounterpart |-> TRUE]
  ELSE IF st = "needs_input" /\ act = "respond" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "submitted", nextAwaiting |-> "none", needsCounterpart |-> TRUE]
  ELSE IF st = "needs_input" /\ act = "respond" /\ ~review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "needs_input" /\ act = "fail" THEN
    [allowed |-> TRUE, nextStatus |-> "failed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "needs_input" /\ act = "cancel" THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "needs_input" /\ act = "expire" THEN
    [allowed |-> TRUE, nextStatus |-> "expired", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "submitted" /\ act = "complete" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "completed", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE IF st = "submitted" /\ act = "return" /\ review THEN
    [allowed |-> TRUE, nextStatus |-> "needs_input", nextAwaiting |-> "assignee", needsCounterpart |-> TRUE]
  ELSE IF st = "submitted" /\ act = "cancel" THEN
    [allowed |-> TRUE, nextStatus |-> "cancelled", nextAwaiting |-> "none", needsCounterpart |-> FALSE]
  ELSE
    [allowed |-> FALSE, nextStatus |-> st, nextAwaiting |-> aw, needsCounterpart |-> FALSE]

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
  /\ lastReplayActor = "none"
  /\ lastReplayKey = "none"
  /\ lastReplayStatus = "none"

ActLazyExpire(r, a, k) ==
  /\ r \in Participants
  /\ a \in ParticipantActions
  /\ k \in Keys
  /\ keyLog[<<r, k>>] = "none"
  /\ active[r]
  /\ RoleAllowedForAction(r, a)
  /\ status \in Expirable
  /\ deadlinePassed
  /\ status' = "expired"
  /\ awaiting' = "none"
  /\ lastAction' = "expire"
  /\ lastActor' = "S"
  /\ outcome' = "request_expired"
  /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

ActCommit(r, a, k) ==
  /\ r \in Participants
  /\ a \in ParticipantActions
  /\ k \in Keys
  /\ keyLog[<<r, k>>] = "none"
  /\ active[r]
  /\ RoleAllowedForAction(r, a)
  /\ status # "expired"
  /\ ~(status \in Expirable /\ deadlinePassed)
  /\ ~archived
  /\ (a = "return" => returns < MaxReturns)
  /\ LET tr == NextState(status, a, r, rr, awaiting)
     IN /\ tr.allowed
        /\ (tr.needsCounterpart => active[Counterpart(r)])
        /\ status' = tr.nextStatus
        /\ awaiting' = tr.nextAwaiting
        /\ returns' = IF a = "return" THEN returns + 1 ELSE returns
        /\ deadlinePassed' = IF a = "return" THEN FALSE ELSE deadlinePassed
        /\ keyLog' = [keyLog EXCEPT ![<<r, k>>] = tr.nextStatus]
        /\ lastAction' = a
        /\ lastActor' = r
        /\ outcome' = "ok"
        /\ progressedPastDeadline' =
             (progressedPastDeadline \/ (deadlinePassed /\ status \in Expirable /\ tr.nextStatus # "expired"))
        /\ doubleTerminal' =
             (doubleTerminal \/ (status \in Terminal /\ tr.nextStatus # status))
  /\ UNCHANGED <<rr, archived, active, lastReplayActor, lastReplayKey, lastReplayStatus>>

Retry(r, k) ==
  /\ r \in Actors
  /\ k \in Keys
  /\ keyLog[<<r, k>>] # "none"
  /\ lastReplayActor' = r
  /\ lastReplayKey' = k
  /\ lastReplayStatus' = keyLog[<<r, k>>]
  /\ outcome' = "replayed"
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal>>

AdminCancel(k) ==
  /\ k \in Keys
  /\ keyLog[<<"W", k>>] = "none"
  /\ IF status = "expired" THEN
       /\ outcome' = "request_expired"
       /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>
     ELSE IF status \in Expirable /\ deadlinePassed THEN
       /\ status' = "expired"
       /\ awaiting' = "none"
       /\ lastAction' = "expire"
       /\ lastActor' = "S"
       /\ outcome' = "request_expired"
       /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>
     ELSE
       LET tr == NextState(status, "cancel", "W", rr, awaiting)
       IN IF ~tr.allowed THEN
            /\ outcome' = "invalid_transition"
            /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, active, returns, keyLog, lastAction, lastActor, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>
          ELSE
            /\ status' = tr.nextStatus
            /\ awaiting' = tr.nextAwaiting
            /\ keyLog' = [keyLog EXCEPT ![<<"W", k>>] = tr.nextStatus]
            /\ lastAction' = "cancel"
            /\ lastActor' = "W"
            /\ outcome' = "ok"
            /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

Tick ==
  /\ ~deadlinePassed
  /\ status \in Expirable
  /\ deadlinePassed' = TRUE
  /\ UNCHANGED <<status, awaiting, rr, archived, active, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

Sweep ==
  /\ deadlinePassed
  /\ status \in Expirable
  /\ status' = "expired"
  /\ awaiting' = "none"
  /\ lastAction' = "expire"
  /\ lastActor' = "S"
  /\ outcome' = "ok"
  /\ UNCHANGED <<rr, deadlinePassed, archived, active, returns, keyLog, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

Deactivate(p) ==
  /\ p \in Participants
  /\ active[p]
  /\ active' = [active EXCEPT ![p] = FALSE]
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, archived, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

Archive ==
  /\ ~archived
  /\ archived' = TRUE
  /\ UNCHANGED <<status, awaiting, rr, deadlinePassed, active, returns, keyLog, lastAction, lastActor, outcome, progressedPastDeadline, doubleTerminal, lastReplayActor, lastReplayKey, lastReplayStatus>>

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
  /\ keyLog \in [Actors \X Keys -> Statuses \cup {"none"}]
  /\ lastAction \in Actions
  /\ lastActor \in AllActors
  /\ outcome \in Outcomes
  /\ progressedPastDeadline \in BOOLEAN
  /\ doubleTerminal \in BOOLEAN
  /\ lastReplayActor \in Actors \cup {"none"}
  /\ lastReplayKey \in Keys \cup {"none"}
  /\ lastReplayStatus \in Statuses \cup {"none"}

AwaitingPaired ==
  (status = "needs_input") <=> (awaiting \in {"requester", "assignee"})

SubmittedImpliesReview ==
  (status = "submitted") => rr

ExitExists ==
  (status \notin Terminal) => (status \in Expirable \/ status = "submitted")

NoDoubleTerminal == ~doubleTerminal

NoProgressPastDeadlineInv == ~progressedPastDeadline

ReplayResultMatchesFirst ==
  lastReplayActor # "none" =>
    (lastReplayKey \in Keys /\
     keyLog[<<lastReplayActor, lastReplayKey>>] # "none" /\
     lastReplayStatus = keyLog[<<lastReplayActor, lastReplayKey>>])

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
      (rr /\ status = "submitted" /\ status' = "needs_input" /\ awaiting' = "assignee")]_vars

KeyLogImmutable ==
  [][(\A x \in Actors \X Keys : keyLog[x] # "none" => keyLog'[x] = keyLog[x])]_vars

ExpirableLeaves ==
  (status \in Expirable) ~> (status \notin Expirable)

=============================================================================
