---- MODULE NoCopyOfAText ----
EXTENDS Naturals

CONSTANT Loads

VARIABLES load, isLive, isLookedAt, isTyped, field, browserCopy

vars == <<load, isLive, isLookedAt, isTyped, field, browserCopy>>

TypeOK ==
  /\ load \in 1..Loads
  /\ isLive \in BOOLEAN
  /\ isLookedAt \in BOOLEAN
  /\ isTyped \in BOOLEAN
  /\ field \in SUBSET (1..Loads)
  /\ browserCopy \in SUBSET (1..Loads)

Init ==
  /\ load = 1
  /\ isLive = FALSE
  /\ isLookedAt = FALSE
  /\ isTyped = FALSE
  /\ field = {}
  /\ browserCopy = {}

BringBack ==
  /\ ~isLive
  /\ ~isTyped
  /\ field' = browserCopy
  /\ isLookedAt' = FALSE
  /\ UNCHANGED <<load, isLive, isTyped, browserCopy>>

Look ==
  /\ isLookedAt' = TRUE
  /\ field' = IF isTyped THEN field ELSE {}
  /\ UNCHANGED <<load, isLive, isTyped, browserCopy>>

Write ==
  /\ isLookedAt
  /\ field' = field \cup {load}
  /\ isTyped' = TRUE
  /\ UNCHANGED <<load, isLive, isLookedAt, browserCopy>>

GoLive ==
  /\ ~isLive
  /\ isLookedAt
  /\ isLive' = TRUE
  /\ UNCHANGED <<load, isLookedAt, isTyped, field, browserCopy>>

LoadAPage ==
  /\ load < Loads
  /\ load' = load + 1
  /\ isLive' = FALSE
  /\ isLookedAt' = FALSE
  /\ isTyped' = FALSE
  /\ field' = {}
  /\ browserCopy' = field

Next == BringBack \/ Look \/ Write \/ GoLive \/ LoadAPage

Spec == Init /\ [][Next]_vars

ALiveFieldHasOnlyTheTextOfThisLoad == isLive => field \subseteq {load}

TheTypedTextStandsAlone == isTyped => field = {load}
====
