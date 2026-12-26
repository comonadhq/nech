---- MODULE NoCopyOfAText ----
EXTENDS Naturals

CONSTANT Loads

VARIABLES load, isLive, field, typedIn, browserCopy

vars == <<load, isLive, field, typedIn, browserCopy>>

Empty == 0

TypeOK ==
  /\ load \in 1..Loads
  /\ isLive \in BOOLEAN
  /\ field \in 0..Loads
  /\ typedIn \in 0..Loads
  /\ browserCopy \in 0..Loads

Init ==
  /\ load = 1
  /\ isLive = FALSE
  /\ field = Empty
  /\ typedIn = Empty
  /\ browserCopy = Empty

Write ==
  /\ field' = load
  /\ typedIn' = load
  /\ UNCHANGED <<load, isLive, browserCopy>>

GoLive ==
  /\ ~isLive
  /\ isLive' = TRUE
  /\ field' = IF typedIn = load THEN field ELSE Empty
  /\ UNCHANGED <<load, typedIn, browserCopy>>

LoadAPage ==
  /\ load < Loads
  /\ load' = load + 1
  /\ isLive' = FALSE
  /\ browserCopy' = field
  /\ field' \in {Empty, field, browserCopy}
  /\ UNCHANGED typedIn

Next == Write \/ GoLive \/ LoadAPage

Spec == Init /\ [][Next]_vars

ALiveFieldHasOnlyTheTextOfThisLoad == isLive => field \in {Empty, load}

TheTypedTextStays == typedIn = load => field = load
====
