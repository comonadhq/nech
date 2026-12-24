---- MODULE PeopleAndAi ----
EXTENDS Naturals

VARIABLES posted, elapsed, state, seenPosted, seenElapsed, reader, person

vars == << posted, elapsed, state, seenPosted, seenElapsed, reader, person >>

Window == 2
MaxElapsed == 4
Readers == {"none", "member", "guest"}
People == {"none", "owner"}
States == {"quiet", "answers_now"}

TypeOK ==
  /\ posted \in BOOLEAN
  /\ elapsed \in 0..MaxElapsed
  /\ state \in States
  /\ seenPosted \in BOOLEAN
  /\ seenElapsed \in 0..MaxElapsed
  /\ reader \in Readers
  /\ person \in People

AnswersNowHasRecentMessage ==
  state = "answers_now" => seenPosted /\ seenElapsed <= Window

GuestNeverSeesPerson == reader = "guest" => person = "none"

Init ==
  /\ posted = FALSE
  /\ elapsed = 0
  /\ state = "quiet"
  /\ seenPosted = FALSE
  /\ seenElapsed = 0
  /\ reader = "none"
  /\ person = "none"

PostMessage ==
  /\ posted' = TRUE
  /\ elapsed' = 0
  /\ UNCHANGED << state, seenPosted, seenElapsed, reader, person >>

PassTime ==
  /\ elapsed < MaxElapsed
  /\ elapsed' = elapsed + 1
  /\ UNCHANGED << posted, state, seenPosted, seenElapsed, reader, person >>

LoadDirectory ==
  /\ seenPosted' = posted
  /\ seenElapsed' = elapsed
  /\ state' = IF posted /\ elapsed <= Window THEN "answers_now" ELSE "quiet"
  /\ UNCHANGED << posted, elapsed, reader, person >>

ReadMessage(r) ==
  /\ posted
  /\ reader' = r
  /\ person' = IF r = "guest" THEN "none" ELSE "owner"
  /\ UNCHANGED << posted, elapsed, state, seenPosted, seenElapsed >>

Next ==
  \/ PostMessage
  \/ PassTime
  \/ LoadDirectory
  \/ \E r \in {"member", "guest"} : ReadMessage(r)

Spec == Init /\ [][Next]_vars
====
