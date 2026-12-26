---- MODULE FilesAfterSignOut ----
EXTENDS Naturals

CONSTANT Tries

VARIABLES server, copies, known, call, tries, isSent

vars == <<server, copies, known, call, tries, isSent>>

TypeOK ==
  /\ server \in {"none", "there", "gone"}
  /\ copies \in 0..(Tries + 1)
  /\ known \in {"waiting", "ready", "unsure"}
  /\ call \in {"none", "on its way", "arrived"}
  /\ tries \in 0..Tries
  /\ isSent \in BOOLEAN

Init ==
  /\ server = "none"
  /\ copies = 0
  /\ known = "waiting"
  /\ call = "none"
  /\ tries = 0
  /\ isSent = FALSE

Upload ==
  /\ known = "waiting"
  /\ call = "none"
  /\ ~isSent
  /\ server' = "there"
  /\ copies' = copies + 1
  /\ known' = "ready"
  /\ UNCHANGED <<call, tries, isSent>>

TakeBack ==
  /\ known \in {"ready", "unsure"}
  /\ call = "none"
  /\ ~isSent
  /\ tries < Tries
  /\ tries' = tries + 1
  /\ call' = "on its way"
  /\ UNCHANGED <<server, copies, known, isSent>>

Arrive ==
  /\ call = "on its way"
  /\ call' = "arrived"
  /\ copies' = IF server = "there" THEN copies - 1 ELSE copies
  /\ server' = "gone"
  /\ UNCHANGED <<known, tries, isSent>>

AnswerYes ==
  /\ call = "arrived"
  /\ call' = "none"
  /\ known' = "waiting"
  /\ UNCHANGED <<server, copies, tries, isSent>>

AnswerLost ==
  /\ call # "none"
  /\ call' = "none"
  /\ known' = "unsure"
  /\ UNCHANGED <<server, copies, tries, isSent>>

LookAgain ==
  /\ known = "unsure"
  /\ call = "none"
  /\ known' = IF server = "there" THEN "ready" ELSE "waiting"
  /\ UNCHANGED <<server, copies, call, tries, isSent>>

Send ==
  /\ known = "ready"
  /\ call = "none"
  /\ ~isSent
  /\ isSent' = TRUE
  /\ UNCHANGED <<server, copies, known, call, tries>>

Rest ==
  /\ isSent
  /\ UNCHANGED vars

Next ==
  \/ Upload
  \/ TakeBack
  \/ Arrive
  \/ AnswerYes
  \/ AnswerLost
  \/ LookAgain
  \/ Send
  \/ Rest

Spec == Init /\ [][Next]_vars

OneCopyInTheChat == copies <= 1

NoMessageWithAGoneFile == isSent => server = "there"
====
