---- MODULE UploadAddress ----
EXTENDS FiniteSets, Naturals

Calls == {1, 2, 3}
Contents == {"the invoice", "a different file"}
MostTries == 2

VARIABLES step, content, hasAccess, time, files, readers, tries, objects, savedLate

vars == <<step, content, hasAccess, time, files, readers, tries, objects, savedLate>>

InWork == {"reads", "prepared", "in the store"}
IsUsed == files /= {}
IsTheSame(call) == \A file \in files : content[file] = content[call]

Init ==
  /\ step = [call \in Calls |-> "arrived"]
  /\ content \in [Calls -> Contents]
  /\ hasAccess = TRUE
  /\ time = "open"
  /\ files = {}
  /\ readers = {}
  /\ tries = {}
  /\ objects = {}
  /\ savedLate = FALSE

Move(call, next) == step' = [step EXCEPT ![call] = next]

Arrive(call) ==
  /\ step[call] = "arrived"
  /\ IF hasAccess /\ time = "open" /\ Cardinality(readers) < MostTries
     THEN Move(call, "reads") /\ readers' = readers \cup {call}
     ELSE Move(call, "refused") /\ UNCHANGED readers
  /\ UNCHANGED <<content, hasAccess, time, files, tries, objects, savedLate>>

Prepare(call) ==
  /\ step[call] = "reads"
  /\ IF ~hasAccess THEN Move(call, "refused") /\ UNCHANGED tries
     ELSE IF IsUsed
     THEN Move(call, IF IsTheSame(call) THEN "answered" ELSE "refused") /\ UNCHANGED tries
     ELSE Move(call, "prepared") /\ tries' = tries \cup {call}
  /\ UNCHANGED <<content, hasAccess, time, files, readers, objects, savedLate>>

Put(call) ==
  /\ step[call] = "prepared"
  /\ Move(call, "in the store")
  /\ objects' = objects \cup {call}
  /\ UNCHANGED <<content, hasAccess, time, files, readers, tries, savedLate>>

Commit(call) ==
  /\ step[call] = "in the store"
  /\ IF hasAccess /\ ~IsUsed
     THEN /\ files' = files \cup {call}
          /\ step' \in {[step EXCEPT ![call] = "answered"], [step EXCEPT ![call] = "lost"]}
          /\ savedLate' = (savedLate \/ ~hasAccess)
          /\ UNCHANGED objects
     ELSE /\ Move(call, IF hasAccess /\ IsTheSame(call) THEN "answered" ELSE "refused")
          /\ objects' = objects \ {call}
          /\ UNCHANGED <<files, savedLate>>
  /\ UNCHANGED <<content, hasAccess, time, readers, tries>>

Break(call) ==
  /\ step[call] \in InWork
  /\ Move(call, "lost")
  /\ UNCHANGED <<content, hasAccess, time, files, readers, tries, objects, savedLate>>

LoseAccess ==
  /\ hasAccess
  /\ hasAccess' = FALSE
  /\ UNCHANGED <<step, content, time, files, readers, tries, objects, savedLate>>

End ==
  /\ time = "open"
  /\ time' = "ended"
  /\ UNCHANGED <<step, content, hasAccess, files, readers, tries, objects, savedLate>>

WaitOneDay ==
  /\ time = "ended"
  /\ \A call \in Calls : step[call] \notin InWork
  /\ time' = "a day later"
  /\ UNCHANGED <<step, content, hasAccess, files, readers, tries, objects, savedLate>>

Clean ==
  /\ time = "a day later"
  /\ objects \ files /= {}
  /\ objects' = objects \cap files
  /\ tries' = tries \cap files
  /\ UNCHANGED <<step, content, hasAccess, time, files, readers, savedLate>>

Rest ==
  /\ time = "a day later"
  /\ objects \subseteq files
  /\ \A call \in Calls : step[call] \notin InWork \cup {"arrived"}
  /\ UNCHANGED vars

Work(call) == Arrive(call) \/ Prepare(call) \/ Put(call) \/ Commit(call)

Next ==
  \/ \E call \in Calls : Work(call) \/ Break(call)
  \/ LoseAccess
  \/ End
  \/ WaitOneDay
  \/ Clean
  \/ Rest

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A call \in Calls : WF_vars(Work(call))
  /\ WF_vars(End)
  /\ WF_vars(WaitOneDay)
  /\ WF_vars(Clean)

TypeOK ==
  /\ step \in [Calls -> InWork \cup {"arrived", "answered", "refused", "lost"}]
  /\ content \in [Calls -> Contents]
  /\ hasAccess \in BOOLEAN
  /\ time \in {"open", "ended", "a day later"}
  /\ files \subseteq Calls
  /\ readers \subseteq Calls
  /\ tries \subseteq Calls
  /\ objects \subseteq Calls
  /\ savedLate \in BOOLEAN

OneAddressStoresOneFile == Cardinality(files) <= 1

EachGoodAnswerIsAboutTheStoredFile ==
  \A call \in Calls : step[call] = "answered" => IsUsed /\ IsTheSame(call)

TenTriesAtMost == Cardinality(readers) <= MostTries /\ tries \subseteq readers

TheRowNamesEachObject == objects \subseteq tries

NoFileLosesItsContent == files \subseteq objects

NoFileComesAfterTheAccess == ~savedLate

NoLostBytesStay == <>[](objects \subseteq files)
====
