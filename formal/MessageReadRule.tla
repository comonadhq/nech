---- MODULE MessageReadRule ----
EXTENDS Naturals, FiniteSets

CONSTANTS Conversations

VARIABLES member, active, scope, running, list, canRead, before, answers, starts, questions, changes

vars == <<member, active, scope, running, list, canRead, before, answers, starts, questions, changes>>

IsMember(conversation) == active /\ member[conversation]

HasScope == active /\ scope

ReadableBefore == {conversation \in Conversations : IsMember(conversation) /\ HasScope}

Init ==
  /\ member \in [Conversations -> BOOLEAN]
  /\ active \in BOOLEAN
  /\ scope \in BOOLEAN
  /\ running = FALSE
  /\ list = {}
  /\ canRead = FALSE
  /\ before = {}
  /\ answers = {}
  /\ starts = 0
  /\ questions = 0
  /\ changes = 0

StartStatement ==
  /\ ~running
  /\ starts < 2
  /\ running' = TRUE
  /\ list' = {conversation \in Conversations : IsMember(conversation)}
  /\ canRead' = HasScope
  /\ before' = ReadableBefore
  /\ starts' = starts + 1
  /\ questions' = questions + 1
  /\ UNCHANGED <<member, active, scope, answers, changes>>

FinishStatement ==
  /\ running
  /\ running' = FALSE
  /\ answers' = answers \cup {[read |-> IF canRead THEN list ELSE {}, before |-> before]}
  /\ UNCHANGED <<member, active, scope, list, canRead, before, starts, questions, changes>>

ChangeMembership(conversation) ==
  /\ changes < 2
  /\ member' = [member EXCEPT ![conversation] = ~member[conversation]]
  /\ changes' = changes + 1
  /\ UNCHANGED <<active, scope, running, list, canRead, before, answers, starts, questions>>

EndPrincipal ==
  /\ changes < 2
  /\ active
  /\ active' = FALSE
  /\ changes' = changes + 1
  /\ UNCHANGED <<member, scope, running, list, canRead, before, answers, starts, questions>>

EndScope ==
  /\ changes < 2
  /\ scope
  /\ scope' = FALSE
  /\ changes' = changes + 1
  /\ UNCHANGED <<member, active, running, list, canRead, before, answers, starts, questions>>

Rest ==
  /\ ~running
  /\ starts = 2
  /\ UNCHANGED vars

Next ==
  \/ StartStatement
  \/ FinishStatement
  \/ \E conversation \in Conversations : ChangeMembership(conversation)
  \/ EndPrincipal
  \/ EndScope
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ member \in [Conversations -> BOOLEAN]
  /\ active \in BOOLEAN
  /\ scope \in BOOLEAN
  /\ running \in BOOLEAN
  /\ list \subseteq Conversations
  /\ canRead \in BOOLEAN
  /\ before \subseteq Conversations
  /\ answers \subseteq [read : SUBSET Conversations, before : SUBSET Conversations]
  /\ starts \in 0..2
  /\ changes \in 0..2

NoCallerReadsMore == \A answer \in answers : answer.read \subseteq answer.before

NoCallerReadsLess == \A answer \in answers : answer.before \subseteq answer.read

OneQuestionForEachStatement == questions = starts
====
