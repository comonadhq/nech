---- MODULE ConversationReadRules ----
EXTENDS Naturals, FiniteSets

CONSTANTS Chats, PublicChats

Rows == Chats \X {"own", "other"}

VARIABLES member, admin, active, running, list, left, read, open, quiet, exact, answers, starts, questions, changes

vars == <<member, admin, active, running, list, left, read, open, quiet, exact, answers, starts, questions, changes>>

OwnOrManaged(row, isActive, isAdmin) ==
  isActive /\ (row[2] = "own" \/ (isAdmin /\ row[1] \in PublicChats))

RuleBefore(isMember, isActive, isAdmin) ==
  {row \in Rows : (isActive /\ isMember[row[1]]) \/ OwnOrManaged(row, isActive, isAdmin)}

Init ==
  /\ member \in [Chats -> BOOLEAN]
  /\ admin \in BOOLEAN
  /\ active \in BOOLEAN
  /\ running = FALSE
  /\ list = {}
  /\ left = {}
  /\ read = {}
  /\ open = {}
  /\ quiet = TRUE
  /\ exact = {}
  /\ answers = {}
  /\ starts = 0
  /\ questions = 0
  /\ changes = 0

StartStatement ==
  /\ ~running
  /\ starts < 2
  /\ running' = TRUE
  /\ list' = {chat \in Chats : active /\ member[chat]}
  /\ questions' = questions + 1
  /\ left' = Rows
  /\ read' = {}
  /\ exact' = RuleBefore(member, active, admin)
  /\ open' = RuleBefore(member, active, admin)
  /\ quiet' = TRUE
  /\ starts' = starts + 1
  /\ UNCHANGED <<member, admin, active, answers, changes>>

ReadRow(row) ==
  /\ running
  /\ row \in left
  /\ left' = left \ {row}
  /\ read' = IF row[1] \in list \/ OwnOrManaged(row, active, admin) THEN read \cup {row} ELSE read
  /\ UNCHANGED <<member, admin, active, running, list, open, quiet, exact, answers, starts, questions, changes>>

FinishStatement ==
  /\ running
  /\ left = {}
  /\ running' = FALSE
  /\ answers' = answers \cup {[read |-> read, open |-> open, quiet |-> quiet, exact |-> exact]}
  /\ UNCHANGED <<member, admin, active, list, left, read, open, quiet, exact, starts, questions, changes>>

Change(isMember, isActive, isAdmin) ==
  /\ changes < 2
  /\ <<isMember, isActive, isAdmin>> /= <<member, active, admin>>
  /\ member' = isMember
  /\ active' = isActive
  /\ admin' = isAdmin
  /\ open' = open \cup RuleBefore(isMember, isActive, isAdmin)
  /\ quiet' = FALSE
  /\ changes' = changes + 1
  /\ UNCHANGED <<running, list, left, read, exact, answers, starts, questions>>

ChangeMembership(chat) == Change([member EXCEPT ![chat] = ~member[chat]], active, admin)

EndCaller == Change(member, FALSE, admin)

ChangeRole == Change(member, active, ~admin)

Rest ==
  /\ ~running
  /\ starts = 2
  /\ UNCHANGED vars

Next ==
  \/ StartStatement
  \/ \E row \in Rows : ReadRow(row)
  \/ FinishStatement
  \/ \E chat \in Chats : ChangeMembership(chat)
  \/ EndCaller
  \/ ChangeRole
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ member \in [Chats -> BOOLEAN]
  /\ admin \in BOOLEAN
  /\ active \in BOOLEAN
  /\ running \in BOOLEAN
  /\ list \subseteq Chats
  /\ left \subseteq Rows
  /\ read \subseteq Rows
  /\ starts \in 0..2
  /\ changes \in 0..2

QuietReadIsTheRuleBefore == \A answer \in answers : answer.quiet => answer.read = answer.exact

EachRowWasOpenInItsStatement == \A answer \in answers : answer.read \subseteq answer.open

OneQuestionForEachStatement == questions = starts
====
