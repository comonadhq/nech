---- MODULE PendingAnswer ----
EXTENDS Naturals, FiniteSets

CONSTANTS Guests

VARIABLES asker, readers, owner, permitted, answer, waitsFor, seen, sent, sentTo, sentFor, decidedBy

vars == <<asker, readers, owner, permitted, answer, waitsFor, seen, sent, sentTo, sentFor, decidedBy>>

People == {"ada", "bob"}

Audience == readers \cup (IF asker = "member" THEN {"member"} ELSE {})

Covered(reader) == <<owner, reader>> \in permitted

Waits == \E reader \in Audience : ~Covered(reader)

Init ==
  /\ asker \in {"mine", "member"} \cup Guests
  /\ readers = IF asker \in Guests THEN {asker} ELSE {}
  /\ owner = "ada"
  /\ permitted = {}
  /\ answer = "none"
  /\ waitsFor = "nobody"
  /\ seen = [person \in People |-> {}]
  /\ sent = 0
  /\ sentTo = {}
  /\ sentFor = "none"
  /\ decidedBy = "none"

Answer ==
  /\ answer = "none"
  /\ answer' = IF Waits THEN "waiting" ELSE "out"
  /\ waitsFor' = IF Waits THEN owner ELSE "nobody"
  /\ sent' = IF Waits THEN sent ELSE sent + 1
  /\ sentTo' = IF Waits THEN sentTo ELSE Audience
  /\ sentFor' = IF Waits THEN sentFor ELSE owner
  /\ UNCHANGED <<asker, readers, owner, permitted, seen, decidedBy>>

Look(person) ==
  /\ answer = "waiting"
  /\ person = owner
  /\ seen' = [seen EXCEPT ![person] = Audience]
  /\ UNCHANGED <<asker, readers, owner, permitted, answer, waitsFor, sent, sentTo, sentFor, decidedBy>>

Join(guest) ==
  /\ guest \notin readers
  /\ readers' = readers \cup {guest}
  /\ UNCHANGED <<asker, owner, permitted, answer, waitsFor, seen, sent, sentTo, sentFor, decidedBy>>

GiveAway ==
  /\ owner = "ada"
  /\ owner' = "bob"
  /\ answer' = IF answer = "waiting" THEN "none" ELSE answer
  /\ waitsFor' = "nobody"
  /\ UNCHANGED <<asker, readers, permitted, seen, sent, sentTo, sentFor, decidedBy>>

Send(person, always) ==
  /\ answer = "waiting"
  /\ person = owner
  /\ seen[person] = Audience
  /\ answer' = "out"
  /\ waitsFor' = "nobody"
  /\ sent' = sent + 1
  /\ sentTo' = Audience
  /\ sentFor' = owner
  /\ decidedBy' = person
  /\ permitted' = IF always
                  THEN permitted \cup {<<person, reader>> : reader \in Audience}
                  ELSE permitted
  /\ UNCHANGED <<asker, readers, owner, seen>>

Refuse(person) ==
  /\ answer = "waiting"
  /\ person = owner
  /\ answer' = "refused"
  /\ waitsFor' = "nobody"
  /\ sentFor' = owner
  /\ decidedBy' = person
  /\ UNCHANGED <<asker, readers, owner, permitted, seen, sent, sentTo>>

AskAgain ==
  /\ answer \in {"out", "refused"}
  /\ answer' = "none"
  /\ seen' = [person \in People |-> {}]
  /\ sent' = 0
  /\ sentTo' = {}
  /\ sentFor' = "none"
  /\ decidedBy' = "none"
  /\ UNCHANGED <<asker, readers, owner, permitted, waitsFor>>

EndPermission ==
  /\ answer = "none"
  /\ permitted' = {}
  /\ UNCHANGED <<asker, readers, owner, answer, waitsFor, seen, sent, sentTo, sentFor, decidedBy>>

Next ==
  \/ Answer
  \/ \E person \in People : Look(person) \/ Refuse(person)
  \/ \E guest \in Guests : Join(guest)
  \/ GiveAway
  \/ \E person \in People, always \in BOOLEAN : Send(person, always)
  \/ AskAgain
  \/ EndPermission

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ readers \subseteq Guests
  /\ owner \in People
  /\ permitted \subseteq (People \X (Guests \cup {"member"}))
  /\ answer \in {"none", "waiting", "out", "refused"}
  /\ sentTo \subseteq (Guests \cup {"member"})
  /\ decidedBy \in People \cup {"none"}
  /\ waitsFor \in People \cup {"nobody"}

NoTextBeforeAYes ==
  (sent > 0 /\ decidedBy = "none") =>
    \A reader \in sentTo : <<sentFor, reader>> \in permitted

OnlyThePersonDecides == decidedBy # "none" => decidedBy = sentFor

NobodyInheritsAText == answer = "waiting" => waitsFor = owner

AYesCoversWhatThePersonSaw ==
  (sent > 0 /\ decidedBy # "none") => sentTo = seen[decidedBy]

OneAnswer == sent = (IF answer = "out" THEN 1 ELSE 0)
====
