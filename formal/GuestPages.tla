---- MODULE GuestPages ----
VARIABLES startedWithDraft, page, access, checking, confirmedHere, hasDraft

vars == <<startedWithDraft, page, access, checking, confirmedHere, hasDraft>>
Live == {"waiting", "chat"}
Ends == {"blocked", "expired", "revoked", "replaced", "logged_out", "missing"}

Init ==
  /\ page \in Live
  /\ access = "open"
  /\ checking = FALSE
  /\ confirmedHere = FALSE
  /\ startedWithDraft = (page = "chat")
  /\ hasDraft = startedWithDraft

EndAccess(cause) ==
  /\ access = "open"
  /\ access' = cause
  /\ UNCHANGED <<page, checking, confirmedHere, hasDraft>>

CloseStream ==
  /\ page = "chat"
  /\ access \in Ends
  /\ ~checking
  /\ checking' = TRUE
  /\ UNCHANGED <<page, access, confirmedHere, hasDraft>>

CheckSession ==
  /\ page \in Live
  /\ access \in Ends
  /\ page' = IF access = "logged_out" THEN "missing" ELSE access
  /\ checking' = FALSE
  /\ UNCHANGED <<access, confirmedHere, hasDraft>>

TellLeft ==
  /\ access = "logged_out"
  /\ page # "logged_out"
  /\ page' = "logged_out"
  /\ checking' = FALSE
  /\ UNCHANGED <<access, confirmedHere, hasDraft>>

ConfirmLeave ==
  /\ access = "open"
  /\ access' = "logged_out"
  /\ page' = "logged_out"
  /\ confirmedHere' = TRUE
  /\ hasDraft' = FALSE
  /\ UNCHANGED checking

Step ==
  \/ \E cause \in Ends : EndAccess(cause)
  \/ CloseStream \/ CheckSession \/ TellLeft \/ ConfirmLeave
  \/ (page \in Ends /\ UNCHANGED vars)

Next == Step /\ UNCHANGED startedWithDraft

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ page \in Live \cup Ends
  /\ access \in Ends \cup {"open"}
  /\ {checking, confirmedHere, startedWithDraft, hasDraft} \subseteq BOOLEAN

CheckBeforeClearing == checking => page = "chat"

TheEndMatchesAccess ==
  page \in Ends => (page = access \/ (access = "logged_out" /\ page = "missing"))

OnlyConfirmationClearsText == hasDraft = (startedWithDraft /\ ~confirmedHere)
====
