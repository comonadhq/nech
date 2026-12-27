---- MODULE FilesAfterSignOut ----
EXTENDS Naturals

CONSTANT Tries

VARIABLES server, copies, known, calls, tries, isSent

vars == <<server, copies, known, calls, tries, isSent>>

Calls == {1, 2}

TypeOK ==
  /\ server \in {"none", "there", "gone"}
  /\ copies \in 0..(Tries + 1)
  /\ known \in {"waiting", "ready", "unsure"}
  /\ calls \in [Calls -> {"none", "on its way", "arrived"}]
  /\ tries \in 0..Tries
  /\ isSent \in BOOLEAN

Init ==
  /\ server = "none"
  /\ copies = 0
  /\ known = "waiting"
  /\ calls = [one \in Calls |-> "none"]
  /\ tries = 0
  /\ isSent = FALSE

EachCallHasItsAnswer == \A one \in Calls : calls[one] = "none"

Upload ==
  /\ known = "waiting"
  /\ EachCallHasItsAnswer
  /\ ~isSent
  /\ server' = "there"
  /\ copies' = copies + 1
  /\ known' = "ready"
  /\ UNCHANGED <<calls, tries, isSent>>

TakeBack(one) ==
  /\ known \in {"ready", "unsure"}
  /\ calls[one] = "none"
  /\ ~isSent
  /\ tries < Tries
  /\ tries' = tries + 1
  /\ calls' = [calls EXCEPT ![one] = "on its way"]
  /\ UNCHANGED <<server, copies, known, isSent>>

Arrive(one) ==
  /\ calls[one] = "on its way"
  /\ calls' = [calls EXCEPT ![one] = "arrived"]
  /\ copies' = IF server = "there" THEN copies - 1 ELSE copies
  /\ server' = "gone"
  /\ UNCHANGED <<known, tries, isSent>>

AnswerYes(one) ==
  /\ calls[one] = "arrived"
  /\ calls' = [calls EXCEPT ![one] = "none"]
  /\ known' = "waiting"
  /\ UNCHANGED <<server, copies, tries, isSent>>

AnswerLost(one) ==
  /\ calls[one] # "none"
  /\ calls' = [calls EXCEPT ![one] = "none"]
  /\ known' = IF known = "waiting" THEN known ELSE "unsure"
  /\ UNCHANGED <<server, copies, tries, isSent>>

LookAgain ==
  /\ known = "unsure"
  /\ EachCallHasItsAnswer
  /\ known' = IF server = "there" THEN "ready" ELSE "waiting"
  /\ UNCHANGED <<server, copies, calls, tries, isSent>>

Send ==
  /\ known = "ready"
  /\ EachCallHasItsAnswer
  /\ ~isSent
  /\ isSent' = TRUE
  /\ UNCHANGED <<server, copies, known, calls, tries>>

Rest ==
  /\ isSent
  /\ UNCHANGED vars

Next ==
  \/ Upload
  \/ \E one \in Calls : TakeBack(one) \/ Arrive(one) \/ AnswerYes(one) \/ AnswerLost(one)
  \/ LookAgain
  \/ Send
  \/ Rest

Spec == Init /\ [][Next]_vars

OneCopyInTheChat == copies <= 1

NoMessageWithAGoneFile == isSent => server = "there"
====
