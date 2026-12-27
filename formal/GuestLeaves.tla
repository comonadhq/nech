---- MODULE GuestLeaves ----
VARIABLES access, isCounted, question, hasReply, card, hasYes, second, readBySecond, page

vars == <<access, isCounted, question, hasReply, card, hasYes, second, readBySecond, page>>

Init ==
  /\ access = "works"
  /\ isCounted = TRUE
  /\ question = "none"
  /\ hasReply = FALSE
  /\ card = "none"
  /\ hasYes = FALSE
  /\ second = FALSE
  /\ readBySecond = FALSE
  /\ page = "chat"

LostItsAsker == card = "ended" /\ ~hasYes /\ second

EndAccess ==
  /\ access' = "ended"
  /\ isCounted' = FALSE
  /\ question' = IF question = "open" THEN (IF hasReply THEN "expired" ELSE "cancelled") ELSE question
  /\ card' = IF card = "waiting" THEN "ended" ELSE card

KeepAccess == UNCHANGED <<access, isCounted, question, card>>

Ask ==
  /\ access = "works"
  /\ question = "none"
  /\ question' = "open"
  /\ UNCHANGED <<access, isCounted, hasReply, card, hasYes, second, readBySecond, page>>

ReplyInThread ==
  /\ question = "open"
  /\ ~hasReply
  /\ hasReply' = TRUE
  /\ UNCHANGED <<access, isCounted, question, card, hasYes, second, readBySecond, page>>

HoldAnswer ==
  /\ question = "open"
  /\ card = "none"
  /\ card' = "waiting"
  /\ UNCHANGED <<access, isCounted, question, hasReply, hasYes, second, readBySecond, page>>

SayYes ==
  /\ card = "waiting"
  /\ card' = "sent"
  /\ hasYes' = TRUE
  /\ question' = "answered"
  /\ readBySecond' = second
  /\ UNCHANGED <<access, isCounted, hasReply, second, page>>

SayNo ==
  /\ card = "waiting"
  /\ card' = "refused"
  /\ UNCHANGED <<access, isCounted, question, hasReply, hasYes, second, readBySecond, page>>

SendSameWords ==
  /\ card \in {"ended", "sent"}
  /\ ~LostItsAsker
  /\ readBySecond' = (readBySecond \/ second)
  /\ UNCHANGED <<access, isCounted, question, hasReply, card, hasYes, second, page>>

SecondGuestComesOrGoes ==
  /\ second' = ~second
  /\ UNCHANGED <<access, isCounted, question, hasReply, card, hasYes, readBySecond, page>>

ManagerStops ==
  /\ access \in {"works", "blocked"}
  /\ EndAccess
  /\ UNCHANGED <<hasReply, hasYes, second, readBySecond, page>>

ManagerBlocks ==
  /\ access = "works"
  /\ access' = "blocked"
  /\ UNCHANGED <<isCounted, question, hasReply, card, hasYes, second, readBySecond, page>>

PressLeave ==
  /\ page \in {"chat", "not_ended"}
  /\ page' = "asks"
  /\ UNCHANGED <<access, isCounted, question, hasReply, card, hasYes, second, readBySecond>>

LeaveIsConfirmed ==
  /\ page = "asks"
  /\ access # "blocked"
  /\ IF access = "works" THEN EndAccess ELSE KeepAccess
  /\ page' = "left"
  /\ UNCHANGED <<hasReply, hasYes, second, readBySecond>>

LeaveIsRefused ==
  /\ page = "asks"
  /\ access = "blocked"
  /\ KeepAccess
  /\ page' = "blocked"
  /\ UNCHANGED <<hasReply, hasYes, second, readBySecond>>

AnswerOfLeaveIsLost ==
  /\ page = "asks"
  /\ IF access = "works" THEN (EndAccess \/ KeepAccess) ELSE KeepAccess
  /\ page' = "not_ended"
  /\ UNCHANGED <<hasReply, hasYes, second, readBySecond>>

Next ==
  \/ Ask \/ ReplyInThread \/ HoldAnswer \/ SayYes \/ SayNo \/ SendSameWords
  \/ SecondGuestComesOrGoes \/ ManagerStops \/ ManagerBlocks
  \/ PressLeave \/ LeaveIsConfirmed \/ LeaveIsRefused \/ AnswerOfLeaveIsLost

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ access \in {"works", "blocked", "ended"}
  /\ isCounted \in BOOLEAN
  /\ question \in {"none", "open", "answered", "cancelled", "expired"}
  /\ hasReply \in BOOLEAN
  /\ card \in {"none", "waiting", "sent", "refused", "ended"}
  /\ hasYes \in BOOLEAN
  /\ second \in BOOLEAN
  /\ readBySecond \in BOOLEAN
  /\ page \in {"chat", "asks", "left", "blocked", "not_ended"}

NothingWaitsAfterTheEnd == access = "ended" => question # "open" /\ card # "waiting"

ThePlaceIsFree == isCounted <=> access # "ended"

TheReplyStays == hasReply => question # "cancelled"

WordsNeedAYes == readBySecond => hasYes

ThePageIsTrue == page = "left" => access = "ended"
====
