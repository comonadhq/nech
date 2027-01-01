---- MODULE AiSetup ----
EXTENDS Naturals, FiniteSets

CONSTANTS Names, Destinations

VARIABLES page, preselected, approvals, identities, code, questions, answered, shown, allowedOpen

vars == <<page, preselected, approvals, identities, code, questions, answered, shown, allowedOpen>>

Clients == Names \X Destinations
NoPage == <<"none", "none">>

Init ==
  /\ page = NoPage
  /\ preselected = "none"
  /\ approvals = {}
  /\ identities = [client \in Clients |-> 0]
  /\ code = "none"
  /\ questions = 0
  /\ answered = FALSE
  /\ shown = "waiting"
  /\ allowedOpen = FALSE

Matches(name, destination) == <<name, destination>> \in approvals

KnownName(name) == \E destination \in Destinations : Matches(name, destination)

OpenAllowPage(name, destination) ==
  /\ page = NoPage
  /\ page' = <<name, destination>>
  /\ preselected' =
       IF Matches(name, destination) THEN "existing"
       ELSE IF KnownName(name) THEN "open"
       ELSE "new"
  /\ UNCHANGED <<approvals, identities, code, questions, answered, shown, allowedOpen>>

SayDifferent ==
  /\ preselected = "open"
  /\ preselected' = "new"
  /\ UNCHANGED <<page, approvals, identities, code, questions, answered, shown, allowedOpen>>

Allow ==
  /\ page # NoPage
  /\ preselected # "open"
  /\ approvals' = approvals \cup {page}
  /\ identities' = [identities EXCEPT ![page] = IF preselected = "existing" THEN @ ELSE @ + 1]
  /\ code' = "issued"
  /\ questions' = 0
  /\ answered' = FALSE
  /\ shown' = "waiting"
  /\ allowedOpen' = (preselected = "open")
  /\ page' = NoPage
  /\ preselected' = "none"

Deny ==
  /\ page # NoPage
  /\ page' = NoPage
  /\ preselected' = "none"
  /\ UNCHANGED <<approvals, identities, code, questions, answered, shown, allowedOpen>>

SignIn ==
  /\ code = "issued"
  /\ code' = "exchanged"
  /\ UNCHANGED <<page, preselected, approvals, identities, questions, answered, shown, allowedOpen>>

Expire ==
  /\ code = "issued"
  /\ code' = "expired"
  /\ UNCHANGED <<page, preselected, approvals, identities, questions, answered, shown, allowedOpen>>

SendQuestion ==
  /\ shown = "signed_in"
  /\ questions' = IF questions = 0 THEN 1 ELSE questions
  /\ UNCHANGED <<page, preselected, approvals, identities, code, answered, shown, allowedOpen>>

Answer ==
  /\ questions > 0
  /\ answered' = TRUE
  /\ UNCHANGED <<page, preselected, approvals, identities, code, questions, shown, allowedOpen>>

Recorded ==
  CASE code = "none" -> "waiting"
    [] code = "issued" -> "allowed"
    [] code = "expired" -> "stopped"
    [] code = "exchanged" /\ ~answered -> "signed_in"
    [] code = "exchanged" /\ answered -> "answered"

Poll ==
  /\ shown' = Recorded
  /\ UNCHANGED <<page, preselected, approvals, identities, code, questions, answered, allowedOpen>>

Next ==
  \/ \E name \in Names, destination \in Destinations : OpenAllowPage(name, destination)
  \/ SayDifferent
  \/ Allow
  \/ Deny
  \/ SignIn
  \/ Expire
  \/ SendQuestion
  \/ Answer
  \/ Poll

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ page \in Clients \cup {NoPage}
  /\ preselected \in {"none", "new", "existing", "open"}
  /\ approvals \subseteq Clients
  /\ identities \in [Clients -> 0..3]
  /\ code \in {"none", "issued", "exchanged", "expired"}
  /\ questions \in 0..3
  /\ answered \in BOOLEAN
  /\ shown \in {"waiting", "allowed", "signed_in", "answered", "stopped"}

OnlySameClientPreselected == preselected = "existing" => page \in approvals

AKnownNameNeedsAnAnswer ==
  preselected = "open" => page \notin approvals /\ KnownName(page[1])

NoAllowWithoutAnAnswer == ~allowedOpen

OneIdentityForEachClient == \A client \in Clients : identities[client] <= 1

ShownStepIsRecorded ==
  /\ shown = "allowed" => code # "none"
  /\ shown = "stopped" => code = "expired"
  /\ shown = "signed_in" => code = "exchanged"
  /\ shown = "answered" => code = "exchanged" /\ answered

OneTestQuestion == questions <= 1
====
