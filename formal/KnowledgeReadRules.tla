---- MODULE KnowledgeReadRules ----
EXTENDS Naturals, FiniteSets

Callers == {"person", "ai"}
Chats == {"room", "vault"}
Rows == {<<"workspace", "all">>} \cup {<<"personal", one>> : one \in Callers} \cup {<<"chat", chat>> : chat \in Chats}

VARIABLES mayRead, chats, current, running, workspace, owner, list, left, read, open, quiet, answers, asked, starts, changes

vars == <<mayRead, chats, current, running, workspace, owner, list, left, read, open, quiet, answers, asked, starts, changes>>

Unknown == "unknown"
Nobody == "nobody"

RowsOf(one, rights, places) ==
  IF rights[one]
  THEN {row \in Rows : row[1] = "workspace" \/ (row[1] = "personal" /\ row[2] = one) \/ (row[1] = "chat" /\ row[2] \in places[one])}
  ELSE {}

Init ==
  /\ mayRead \in [Callers -> BOOLEAN]
  /\ chats \in [Callers -> SUBSET Chats]
  /\ current \in Callers
  /\ running = FALSE
  /\ workspace = Unknown
  /\ owner = Unknown
  /\ list = {Unknown}
  /\ left = {}
  /\ read = {}
  /\ open = {}
  /\ quiet = TRUE
  /\ answers = {}
  /\ asked = 0
  /\ starts = 0
  /\ changes = 0

StartStatement ==
  /\ ~running
  /\ starts < 2
  /\ running' = TRUE
  /\ workspace' = Unknown
  /\ owner' = Unknown
  /\ list' = {Unknown}
  /\ left' = Rows
  /\ read' = {}
  /\ open' = RowsOf(current, mayRead, chats)
  /\ quiet' = TRUE
  /\ asked' = 0
  /\ starts' = starts + 1
  /\ UNCHANGED <<mayRead, chats, current, answers, changes>>

FindWorkspace ==
  /\ running
  /\ workspace = Unknown
  /\ workspace' = IF mayRead[current] THEN "all" ELSE Nobody
  /\ asked' = asked + 1
  /\ UNCHANGED <<mayRead, chats, current, running, owner, list, left, read, open, quiet, answers, starts, changes>>

FindOwner ==
  /\ running
  /\ owner = Unknown
  /\ owner' = IF mayRead[current] THEN current ELSE Nobody
  /\ asked' = asked + 1
  /\ UNCHANGED <<mayRead, chats, current, running, workspace, list, left, read, open, quiet, answers, starts, changes>>

FindChats ==
  /\ running
  /\ list = {Unknown}
  /\ list' = IF mayRead[current] THEN chats[current] ELSE {}
  /\ asked' = asked + 1
  /\ UNCHANGED <<mayRead, chats, current, running, workspace, owner, left, read, open, quiet, answers, starts, changes>>

IsShown(row) ==
  /\ workspace = "all"
  /\ row[1] = "workspace" \/ (row[1] = "personal" /\ row[2] = owner) \/ (row[1] = "chat" /\ row[2] \in list)

ReadRow(row) ==
  /\ running
  /\ row \in left
  /\ workspace # Unknown
  /\ row[1] = "personal" => owner # Unknown
  /\ row[1] = "chat" => list # {Unknown}
  /\ left' = left \ {row}
  /\ read' = IF IsShown(row) THEN read \cup {row} ELSE read
  /\ UNCHANGED <<mayRead, chats, current, running, workspace, owner, list, open, quiet, answers, asked, starts, changes>>

FinishStatement ==
  /\ running
  /\ left = {}
  /\ running' = FALSE
  /\ answers' = answers \cup {[read |-> read, open |-> open, quiet |-> quiet, asked |-> asked]}
  /\ UNCHANGED <<mayRead, chats, current, workspace, owner, list, left, read, open, quiet, asked, starts, changes>>

Change(who, rights, places) ==
  /\ changes < 1
  /\ <<who, rights, places>> # <<current, mayRead, chats>>
  /\ current' = who
  /\ mayRead' = rights
  /\ chats' = places
  /\ open' = open \cup RowsOf(who, rights, places)
  /\ quiet' = FALSE
  /\ changes' = changes + 1
  /\ UNCHANGED <<running, workspace, owner, list, left, read, answers, asked, starts>>

NameOtherCaller == \E one \in Callers : Change(one, mayRead, chats)

EndRight == \E one \in Callers : Change(current, [mayRead EXCEPT ![one] = FALSE], chats)

LeaveChat == \E one \in Callers, chat \in Chats : Change(current, mayRead, [chats EXCEPT ![one] = @ \ {chat}])

Rest ==
  /\ ~running
  /\ starts = 2
  /\ UNCHANGED vars

Next ==
  \/ StartStatement \/ FindWorkspace \/ FindOwner \/ FindChats
  \/ \E row \in Rows : ReadRow(row)
  \/ FinishStatement \/ NameOtherCaller \/ EndRight \/ LeaveChat \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ mayRead \in [Callers -> BOOLEAN]
  /\ chats \in [Callers -> SUBSET Chats]
  /\ current \in Callers
  /\ running \in BOOLEAN
  /\ read \subseteq Rows
  /\ left \subseteq Rows
  /\ starts \in 0..2
  /\ changes \in 0..1

EachRowBelongsToOneCaller == \A answer \in answers : answer.read \subseteq answer.open

QuietReadIsTheRuleBefore == \A answer \in answers : answer.quiet => answer.read = answer.open

ThreeQuestionsAtMost == \A answer \in answers : answer.asked <= 3
====
