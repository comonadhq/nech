---- MODULE WorkspaceAddress ----
EXTENDS Naturals

VARIABLES current, reused, phase, page, draft, message, opened, live,
          retried, sentTo, key

vars == <<current, reused, phase, page, draft, message, opened, live,
          retried, sentTo, key>>

Addresses == {"original", "second", "third"}
Member == current # "absent"
AtOriginal == IF current = "original" THEN "team"
              ELSE IF reused THEN "other" ELSE "none"

Init ==
  /\ current = "second"
  /\ reused \in BOOLEAN
  /\ phase = "beforeNotice"
  /\ page = "original"
  /\ draft = "kept"
  /\ message \in {"typing", "refused"}
  /\ opened = FALSE
  /\ live = TRUE
  /\ retried = FALSE
  /\ sentTo = "none"
  /\ key = "first"

Notice ==
  /\ phase = "beforeNotice"
  /\ phase' = "waiting"
  /\ page' = page
  /\ live' = FALSE
  /\ sentTo' = IF message = "refused" /\ AtOriginal = "team"
               THEN AtOriginal ELSE "none"
  /\ UNCHANGED <<current, reused, draft, message, opened, retried, key>>

ChangeMembership ==
  /\ phase \in {"waiting", "checking"}
  /\ Member
  /\ current' \in Addresses \cup {"absent"}
  /\ reused' \in BOOLEAN
  /\ current' = "original" => ~reused'
  /\ UNCHANGED <<phase, page, draft, message, opened, live, retried, sentTo, key>>

Press ==
  /\ phase = "waiting"
  /\ phase' = "checking"
  /\ opened' = TRUE
  /\ UNCHANGED <<current, reused, page, draft, message, live, retried, sentTo, key>>

ReadFails ==
  /\ phase = "checking"
  /\ phase' = "waiting"
  /\ opened' = FALSE
  /\ UNCHANGED <<current, reused, page, draft, message, live, retried, sentTo, key>>

CheckAddress ==
  /\ phase = "checking"
  /\ phase' = IF Member THEN "open" ELSE "revoked"
  /\ page' = IF Member THEN current ELSE page
  /\ live' = Member
  /\ draft' = draft
  /\ sentTo' = sentTo
  /\ UNCHANGED <<current, reused, message, opened, retried, key>>

Retry ==
  /\ phase = "open"
  /\ message = "refused"
  /\ phase' = "sent"
  /\ retried' = TRUE
  /\ draft' = "cleared"
  /\ sentTo' = IF page = current THEN "team" ELSE AtOriginal
  /\ key' = key
  /\ UNCHANGED <<current, reused, page, message, opened, live>>

Next ==
  \/ Notice
  \/ ChangeMembership
  \/ Press
  \/ ReadFails
  \/ CheckAddress
  \/ Retry
  \/ /\ phase \in {"open", "sent", "revoked"}
     /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars

WaitForThePerson == page # "original" => opened

OnlyThisWorkspace ==
  /\ sentTo # "other"
  /\ phase \in {"open", "sent"} => (Member /\ page = current)
  /\ phase = "revoked" => (~Member /\ ~live /\ page = "original")

KeepTheChat ==
  /\ draft = (IF phase = "sent" THEN "cleared" ELSE "kept")
  /\ phase \in {"waiting", "checking"} => ~live
  /\ phase \in {"open", "sent"} => live

RetryKeepsTheKey ==
  /\ (sentTo # "none") = retried
  /\ retried => (message = "refused" /\ key = "first")
====
