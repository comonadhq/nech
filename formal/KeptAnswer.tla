---- MODULE KeptAnswer ----
EXTENDS Naturals, FiniteSets

CONSTANTS Members, Days

VARIABLES state, confirmed, age, readers, text, copies, changedBy, shown, wasRedacted, source, ended

vars == <<state, confirmed, age, readers, text, copies, changedBy, shown, wasRedacted, source, ended>>

Init ==
  /\ state = "none"
  /\ confirmed = "nobody"
  /\ age = 0
  /\ readers = Members
  /\ text = "none"
  /\ copies = 0
  /\ changedBy = "nobody"
  /\ shown = {}
  /\ wasRedacted = FALSE
  /\ source = "there"
  /\ ended = FALSE

HasEnded == ended \/ (confirmed = "nobody" /\ age >= Days)

IsKnown == state = "active" /\ ~HasEnded /\ text = "answer"

Answer(citesTheFact) ==
  /\ copies < 2
  /\ ~(citesTheFact /\ state = "none")
  /\ IF citesTheFact
     THEN UNCHANGED <<state, age, text, copies, confirmed>>
     ELSE /\ state = "none"
          /\ state' = "active"
          /\ age' = 0
          /\ text' = "answer"
          /\ copies' = copies + 1
          /\ confirmed' = "nobody"
  /\ UNCHANGED <<readers, changedBy, shown, wasRedacted, source, ended>>

DayPasses ==
  /\ state # "none"
  /\ age < Days
  /\ age' = age + 1
  /\ UNCHANGED <<state, confirmed, readers, text, copies, changedBy, shown, wasRedacted, source, ended>>

Confirm(person) ==
  /\ person \in readers
  /\ state = "active"
  /\ text = "answer"
  /\ source = "there"
  /\ confirmed' = person
  /\ ended' = FALSE
  /\ UNCHANGED <<state, age, readers, text, copies, changedBy, shown, wasRedacted, source>>

LoseLastSource ==
  /\ state # "none"
  /\ source' = "gone"
  /\ ended' = TRUE
  /\ shown' = {}
  /\ UNCHANGED <<state, confirmed, age, readers, text, copies, changedBy, wasRedacted>>

GiveNewSource ==
  /\ state = "active"
  /\ source' = "there"
  /\ UNCHANGED <<state, confirmed, age, readers, text, copies, changedBy, shown, wasRedacted, ended>>

ChangeByAi ==
  /\ state = "active"
  /\ confirmed = "nobody"
  /\ state' = "replaced"
  /\ changedBy' = IF confirmed = "nobody" THEN "free" ELSE "confirmed"
  /\ UNCHANGED <<confirmed, age, readers, text, copies, shown, wasRedacted, source, ended>>

WriteText ==
  /\ state = "active"
  /\ text # "redacted"
  /\ text' = "answer"
  /\ UNCHANGED <<state, confirmed, age, readers, copies, changedBy, shown, wasRedacted, source, ended>>

Leave(person) ==
  /\ person \in readers
  /\ readers' = readers \ {person}
  /\ shown' = {read \in shown : read.person # person}
  /\ UNCHANGED <<state, confirmed, age, text, copies, changedBy, wasRedacted, source, ended>>

Read(person) ==
  /\ person \in readers
  /\ IsKnown
  /\ shown' = shown \cup {[person |-> person, ended |-> HasEnded, text |-> text, source |-> source]}
  /\ UNCHANGED <<state, confirmed, age, readers, text, copies, changedBy, wasRedacted, source, ended>>

Redact ==
  /\ state # "none"
  /\ text' = "redacted"
  /\ shown' = {}
  /\ wasRedacted' = TRUE
  /\ UNCHANGED <<state, confirmed, age, readers, copies, changedBy, source, ended>>

Next ==
  \/ \E cites \in BOOLEAN : Answer(cites)
  \/ DayPasses
  \/ \E person \in Members : Confirm(person) \/ Leave(person) \/ Read(person)
  \/ ChangeByAi
  \/ WriteText
  \/ LoseLastSource
  \/ GiveNewSource
  \/ Redact

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ state \in {"none", "active", "replaced"}
  /\ confirmed \in Members \cup {"nobody"}
  /\ age \in 0..Days
  /\ readers \subseteq Members
  /\ text \in {"none", "answer", "redacted"}
  /\ copies \in 0..2
  /\ wasRedacted \in BOOLEAN
  /\ source \in {"there", "gone"}
  /\ ended \in BOOLEAN

NobodyReadsAFactWithoutASource == \A read \in shown : read.source = "there"

ARedactedFactStaysEmpty == wasRedacted => text = "redacted"

NobodyReadsAnEndedFact == \A read \in shown : ~read.ended

NobodyReadsARedactedFact == \A read \in shown : read.text = "answer"

OnlyMembersRead == \A read \in shown : read.person \in readers

ACitedFactMakesNoNewFact == copies <= 1

NoAiChangesAConfirmedFact == changedBy # "confirmed"
====
