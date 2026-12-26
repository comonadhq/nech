---- MODULE SetupAsksAgain ----
EXTENDS Naturals

CONSTANT Most

Questions == 1..Most
Unknown == 0

VARIABLES sent, text, isOpen, knows, seen, isReady, isFresh, hasAskedForNothing

vars == <<sent, text, isOpen, knows, seen, isReady, isFresh, hasAskedForNothing>>

HasTopicsNow ==
  /\ knows # Unknown
  /\ \/ text[knows] = "topics"
     \/ knows > 1 /\ text[knows - 1] = "topics"

Init ==
  /\ sent = 0
  /\ text = [one \in Questions |-> "none"]
  /\ isOpen = FALSE
  /\ knows = Unknown
  /\ seen = "none"
  /\ isReady = FALSE
  /\ isFresh = FALSE
  /\ hasAskedForNothing = FALSE

Open ==
  /\ ~isOpen
  /\ isOpen' = TRUE
  /\ knows' = sent
  /\ seen' = "none"
  /\ isReady' = FALSE
  /\ isFresh' = FALSE
  /\ UNCHANGED <<sent, text, hasAskedForNothing>>

Close ==
  /\ isOpen
  /\ isOpen' = FALSE
  /\ knows' = Unknown
  /\ isReady' = FALSE
  /\ isFresh' = FALSE
  /\ UNCHANGED <<sent, text, seen, hasAskedForNothing>>

AskFirst ==
  /\ isOpen
  /\ sent = 0
  /\ sent' = 1
  /\ knows' = 1
  /\ isFresh' = FALSE
  /\ UNCHANGED <<text, isOpen, seen, isReady, hasAskedForNothing>>

Reply(one) ==
  /\ one <= sent
  /\ text[one] # "topics"
  /\ \E new \in {"hello", "topics"} : text' = [text EXCEPT ![one] = new]
  /\ isFresh' = FALSE
  /\ UNCHANGED <<sent, isOpen, knows, seen, isReady, hasAskedForNothing>>

Read ==
  /\ isOpen
  /\ ~isReady
  /\ knows # Unknown
  /\ seen' = text[knows]
  /\ isReady' = HasTopicsNow
  /\ isFresh' = TRUE
  /\ UNCHANGED <<sent, text, isOpen, knows, hasAskedForNothing>>

SendAgain ==
  /\ isOpen
  /\ ~isReady
  /\ knows # Unknown
  /\ seen = "hello"
  /\ sent < Most
  /\ ~HasTopicsNow
  /\ sent' = sent + 1
  /\ knows' = sent + 1
  /\ seen' = "none"
  /\ isFresh' = FALSE
  /\ hasAskedForNothing' = (hasAskedForNothing \/ HasTopicsNow)
  /\ UNCHANGED <<text, isOpen, isReady>>

Next ==
  \/ Open \/ Close \/ AskFirst \/ Read \/ SendAgain
  \/ \E one \in Questions : Reply(one)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ sent \in 0..Most
  /\ knows \in 0..Most
  /\ text \in [Questions -> {"none", "hello", "topics"}]
  /\ seen \in {"none", "hello", "topics"}
  /\ {isOpen, isReady, isFresh, hasAskedForNothing} \subseteq BOOLEAN

AnOpenDialogKnowsTheLastQuestion == isOpen => knows = sent

LateTopicsCount == isFresh /\ HasTopicsNow => isReady

NoQuestionWhenTheTopicsAreThere == ~hasAskedForNothing
====
