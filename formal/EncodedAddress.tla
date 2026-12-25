---- MODULE EncodedAddress ----
VARIABLES spelling, page, person, step, answer

vars == <<spelling, page, person, step, answer>>

Init ==
  /\ spelling \in {"plain", "encoded", "encoded twice"}
  /\ page \in {"protected", "open"}
  /\ person \in {"signed in", "nobody"}
  /\ step = "proxy"
  /\ answer = "none"

ProxyDecides ==
  /\ step = "proxy"
  /\ LET knows == spelling \in {"plain", "encoded"}
         asks == knows /\ page = "protected" /\ person = "nobody"
     IN /\ step' = IF asks THEN "done" ELSE "router"
        /\ answer' = IF asks THEN "sign-in page" ELSE "none"
  /\ UNCHANGED <<spelling, page, person>>

RouterAnswers ==
  /\ step = "router"
  /\ step' = "done"
  /\ answer' = IF spelling = "plain" THEN "page" ELSE "error"
  /\ UNCHANGED <<spelling, page, person>>

Rest ==
  /\ step = "done"
  /\ UNCHANGED vars

Next == ProxyDecides \/ RouterAnswers \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"proxy", "router", "done"}
  /\ answer \in {"none", "sign-in page", "page", "error"}

NobodyMeetsAnError ==
  (step = "done" /\ page = "protected" /\ person = "nobody" /\ spelling # "encoded twice")
    => answer = "sign-in page"

AnOpenPageAsksNobody == page = "open" => answer # "sign-in page"

ASignedInPersonPasses == person = "signed in" => answer # "sign-in page"
====
