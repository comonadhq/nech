---- MODULE NoCopyOfAText ----

CONSTANTS Alice, Bob, Nobody

VARIABLES person, page, field, browserCopy

vars == <<person, page, field, browserCopy>>

People == {Alice, Bob}

TypeOK ==
  /\ person \in People \cup {Nobody}
  /\ page \in {"sign-in form", "chat"}
  /\ field \in People \cup {Nobody}
  /\ browserCopy \in People \cup {Nobody}

Init ==
  /\ person = Nobody
  /\ page = "sign-in form"
  /\ field = Nobody
  /\ browserCopy = Nobody

SignIn(one) ==
  /\ person = Nobody
  /\ person' = one
  /\ UNCHANGED <<page, field, browserCopy>>

OpenChat ==
  /\ person # Nobody
  /\ page = "sign-in form"
  /\ page' = "chat"
  /\ field' = Nobody
  /\ UNCHANGED <<person, browserCopy>>

Write ==
  /\ page = "chat"
  /\ field' = person
  /\ UNCHANGED <<person, page, browserCopy>>

EndSession ==
  /\ page = "chat"
  /\ person' = Nobody
  /\ page' = "sign-in form"
  /\ field' = Nobody
  /\ browserCopy' = Nobody

GoBack ==
  /\ person # Nobody
  /\ page = "sign-in form"
  /\ page' = "chat"
  /\ field' = browserCopy
  /\ UNCHANGED <<person, browserCopy>>

Next ==
  \/ \E one \in People : SignIn(one)
  \/ OpenChat
  \/ Write
  \/ EndSession
  \/ GoBack

Spec == Init /\ [][Next]_vars

AFieldHasOnlyTheTextOfItsPerson == field \in {Nobody, person}
====
