---- MODULE MessageReadOneCall ----
EXTENDS Naturals, FiniteSets

CONSTANTS Conversations

VARIABLES member, scope, caller, callers, step, front, canRead, listed, examined, rows, questions, changes

vars == <<member, scope, caller, callers, step, front, canRead, listed, examined, rows, questions, changes>>

Callers == {"person", "guest"}

Messages == [conversation : Conversations, age : {"early", "new"}]

InWindow(reader, message) == reader = "guest" => message.age = "new"

ReadsAlone(reader) ==
  {message \in Messages :
    /\ scope[reader]
    /\ message.conversation \in member[reader]
    /\ InWindow(reader, message)}

Init ==
  /\ member \in [Callers -> SUBSET Conversations]
  /\ scope \in [Callers -> BOOLEAN]
  /\ caller \in Callers
  /\ callers = {caller}
  /\ step = "front"
  /\ front = {}
  /\ canRead = FALSE
  /\ listed = {}
  /\ examined = {}
  /\ rows = {}
  /\ questions = 0
  /\ changes = 0

AskConversations ==
  /\ step = "front"
  /\ front' = member[caller]
  /\ step' = "scope"
  /\ questions' = questions + 1
  /\ UNCHANGED <<member, scope, caller, callers, canRead, listed, examined, rows, changes>>

AskScope ==
  /\ step = "scope"
  /\ canRead' = scope[caller]
  /\ step' = "list"
  /\ questions' = questions + 1
  /\ UNCHANGED <<member, scope, caller, callers, front, listed, examined, rows, changes>>

AskOneCall ==
  /\ step = "list"
  /\ listed' = IF scope[caller] /\ caller # "guest" THEN member[caller] ELSE {}
  /\ step' = "rows"
  /\ questions' = questions + 1
  /\ UNCHANGED <<member, scope, caller, callers, front, canRead, examined, rows, changes>>

ReadMessage(message) ==
  /\ step = "rows"
  /\ message \notin examined
  /\ examined' = examined \cup {message}
  /\ rows' = IF /\ message.conversation \in front
                /\ canRead
                /\ (message.conversation \in listed \/ message \in ReadsAlone(caller))
             THEN rows \cup {message}
             ELSE rows
  /\ questions' = questions
  /\ UNCHANGED <<member, scope, caller, callers, step, front, canRead, listed, changes>>

FinishRead ==
  /\ step = "rows"
  /\ examined = Messages
  /\ step' = "done"
  /\ UNCHANGED <<member, scope, caller, callers, front, canRead, listed, examined, rows, questions, changes>>

NameCaller(next) ==
  /\ step # "done"
  /\ changes < 2
  /\ next # caller
  /\ caller' = next
  /\ callers' = callers \cup {next}
  /\ changes' = changes + 1
  /\ UNCHANGED <<member, scope, step, front, canRead, listed, examined, rows, questions>>

Rest ==
  /\ step = "done"
  /\ UNCHANGED vars

Next ==
  \/ AskConversations
  \/ AskScope
  \/ AskOneCall
  \/ \E message \in Messages : ReadMessage(message)
  \/ FinishRead
  \/ \E next \in Callers : NameCaller(next)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ member \in [Callers -> SUBSET Conversations]
  /\ scope \in [Callers -> BOOLEAN]
  /\ caller \in callers
  /\ callers \subseteq Callers
  /\ step \in {"front", "scope", "list", "rows", "done"}
  /\ front \subseteq Conversations
  /\ canRead \in BOOLEAN
  /\ listed \subseteq Conversations
  /\ examined \subseteq Messages
  /\ rows \subseteq examined
  /\ changes \in 0..2

EachMessageHasOneReader ==
  \A message \in rows : \E reader \in callers : message \in ReadsAlone(reader)

OneCallerReadsTheSame == (step = "done" /\ changes = 0) => rows = ReadsAlone(caller)

QuestionsDoNotGrow == questions <= 3
====
