---- MODULE PeopleAndAi ----
EXTENDS Naturals

VARIABLES posted, elapsed, state, seenPosted, seenElapsed, reader, person,
  access, seenAccess, guestFact

vars == << posted, elapsed, state, seenPosted, seenElapsed, reader, person,
  access, seenAccess, guestFact >>

Window == 2
MaxElapsed == 4
Readers == {"none", "member", "guest"}
People == {"none", "owner"}
States == {"quiet", "answers_now"}
Access == {"pending", "open", "blocked", "revoked", "ended"}
GuestFacts == {"none", "has_access"}

TypeOK ==
  /\ posted \in BOOLEAN
  /\ elapsed \in 0..MaxElapsed
  /\ state \in States
  /\ seenPosted \in BOOLEAN
  /\ seenElapsed \in 0..MaxElapsed
  /\ reader \in Readers
  /\ person \in People
  /\ access \in Access
  /\ seenAccess \in Access
  /\ guestFact \in GuestFacts

AnswersNowHasRecentMessage ==
  state = "answers_now" => seenPosted /\ seenElapsed <= Window

GuestNeverSeesPerson == reader = "guest" => person = "none"

OnlyOpenGuestIsSent == guestFact = "has_access" => seenAccess = "open"

Init ==
  /\ posted = FALSE
  /\ elapsed = 0
  /\ state = "quiet"
  /\ seenPosted = FALSE
  /\ seenElapsed = 0
  /\ reader = "none"
  /\ person = "none"
  /\ access = "pending"
  /\ seenAccess = "pending"
  /\ guestFact = "none"

PostMessage ==
  /\ posted' = TRUE
  /\ elapsed' = 0
  /\ UNCHANGED << state, seenPosted, seenElapsed, reader, person, access, seenAccess, guestFact >>

PassTime ==
  /\ elapsed < MaxElapsed
  /\ elapsed' = elapsed + 1
  /\ UNCHANGED << posted, state, seenPosted, seenElapsed, reader, person, access, seenAccess, guestFact >>

LoadDirectory ==
  /\ seenPosted' = posted
  /\ seenElapsed' = elapsed
  /\ state' = IF posted /\ elapsed <= Window THEN "answers_now" ELSE "quiet"
  /\ seenAccess' = access
  /\ guestFact' = IF access = "open" THEN "has_access" ELSE "none"
  /\ UNCHANGED << posted, elapsed, reader, person, access >>

ReadMessage(r) ==
  /\ posted
  /\ reader' = r
  /\ person' = IF r = "guest" THEN "none" ELSE "owner"
  /\ UNCHANGED << posted, elapsed, state, seenPosted, seenElapsed, access, seenAccess, guestFact >>

ChangeAccess(a) ==
  /\ access' = a
  /\ UNCHANGED << posted, elapsed, state, seenPosted, seenElapsed, reader, person, seenAccess, guestFact >>

Next ==
  \/ PostMessage
  \/ PassTime
  \/ LoadDirectory
  \/ \E r \in {"member", "guest"} : ReadMessage(r)
  \/ \E a \in Access : ChangeAccess(a)

Spec == Init /\ [][Next]_vars
====
