---- MODULE FilesKeepAndClean ----
VARIABLES content, declared, infected, notes, structure, step, stored, verdict

file == <<content, declared, infected, notes, structure>>
vars == <<file, step, stored, verdict>>

HidesAPage == content = "page" /\ declared # "page"
IsAPictureWithADifferentName == content = "picture" /\ declared \in {"page", "text"}
LacksItsFixedStart == content = "unknown" /\ declared = "picture"
IsOfTheWrongType == HidesAPage \/ IsAPictureWithADifferentName \/ LacksItsFixedStart
IsHonest ==
  \/ content = "picture" /\ declared \in {"picture", "other picture"}
  \/ content = "page" /\ declared = "page"
  \/ content = "unknown" /\ declared \in {"other picture", "page", "text"}

Init ==
  /\ content \in {"picture", "page", "program", "unknown"}
  /\ declared \in {"picture", "other picture", "page", "text"}
  /\ infected \in BOOLEAN
  /\ notes \in BOOLEAN
  /\ structure \in {"whole", "damaged"}
  /\ step = "arrived"
  /\ stored = "nothing"
  /\ verdict = "none"

CleanFile ==
  /\ step = "arrived"
  /\ step' = IF notes /\ structure = "damaged" THEN "refused" ELSE "stored"
  /\ stored' = IF notes /\ structure = "damaged" THEN "nothing" ELSE "without notes"
  /\ UNCHANGED <<file, verdict>>

LocalScan ==
  /\ step = "stored"
  /\ step' = IF content = "program" \/ IsOfTheWrongType THEN "deleted" ELSE "scanned"
  /\ verdict' = IF content = "program" THEN "program file" ELSE IF IsOfTheWrongType THEN "wrong file type" ELSE "none"
  /\ UNCHANGED <<file, stored>>

LiveScan ==
  /\ step = "scanned"
  /\ step' = IF infected THEN "deleted" ELSE "open"
  /\ verdict' = IF infected THEN "virus found" ELSE "none"
  /\ UNCHANGED <<file, stored>>

Rest ==
  /\ step \in {"refused", "deleted", "open"}
  /\ UNCHANGED vars

Next ==
  \/ CleanFile
  \/ LocalScan
  \/ LiveScan
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"arrived", "stored", "scanned", "refused", "deleted", "open"}
  /\ stored \in {"nothing", "without notes", "with notes"}
  /\ verdict \in {"none", "program file", "wrong file type", "virus found"}

NoFileKeepsItsNotes == stored # "with notes"

ADamagedFileWithNotesStaysOut ==
  notes /\ structure = "damaged" => stored = "nothing"

AnHonestFileStays == IsHonest /\ ~infected => step # "deleted"

NoHiddenPageOpens == step = "open" => ~HidesAPage /\ content # "program"

TheWordVirusIsTrue == verdict = "virus found" => infected
====
