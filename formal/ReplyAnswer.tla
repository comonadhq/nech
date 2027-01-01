---- MODULE ReplyAnswer ----
EXTENDS Naturals, FiniteSets

CONSTANTS Texts

VARIABLES question, waiting, kinds, seen, sent, asMessage, refused, replaced, arrived

vars == <<question, waiting, kinds, seen, sent, asMessage, refused, replaced, arrived>>

None == 0

Init ==
  /\ question = "open"
  /\ waiting = None
  /\ kinds = [text \in 1..Texts |-> "none"]
  /\ seen = None
  /\ sent = {}
  /\ asMessage = {}
  /\ refused = {}
  /\ replaced = {}
  /\ arrived = 0

MayTakeThePlace == IF waiting = None THEN TRUE ELSE kinds[waiting] = "reply"

Hold(text) ==
  /\ waiting' = text
  /\ replaced' = IF waiting = None THEN replaced ELSE replaced \cup {waiting}
  /\ UNCHANGED <<question, seen, sent, asMessage, refused>>

Write(kind) ==
  /\ arrived < Texts
  /\ arrived' = arrived + 1
  /\ kinds' = [kinds EXCEPT ![arrived + 1] = kind]
  /\ IF question = "open" /\ MayTakeThePlace
     THEN Hold(arrived + 1)
     ELSE IF question = "ended" /\ kind = "reply"
       THEN asMessage' = asMessage \cup {arrived + 1} /\ UNCHANGED <<question, waiting, seen, sent, refused, replaced>>
       ELSE refused' = refused \cup {arrived + 1} /\ UNCHANGED <<question, waiting, seen, sent, asMessage, replaced>>

Look ==
  /\ waiting # None
  /\ seen' = waiting
  /\ UNCHANGED <<question, waiting, kinds, sent, asMessage, refused, replaced, arrived>>

Send ==
  /\ waiting # None
  /\ seen = waiting
  /\ sent' = sent \cup {[text |-> waiting, saw |-> seen]}
  /\ waiting' = None
  /\ question' = "ended"
  /\ UNCHANGED <<kinds, seen, asMessage, refused, replaced, arrived>>

Refuse ==
  /\ waiting # None
  /\ seen = waiting
  /\ refused' = refused \cup {waiting}
  /\ waiting' = None
  /\ question' = "ended"
  /\ UNCHANGED <<kinds, seen, sent, asMessage, replaced, arrived>>

SendAtOnce ==
  /\ arrived < Texts
  /\ question = "open"
  /\ MayTakeThePlace
  /\ arrived' = arrived + 1
  /\ kinds' = [kinds EXCEPT ![arrived + 1] = "reply"]
  /\ asMessage' = asMessage \cup {arrived + 1}
  /\ replaced' = IF waiting = None THEN replaced ELSE replaced \cup {waiting}
  /\ waiting' = None
  /\ UNCHANGED <<question, seen, sent, refused>>

Next == SendAtOnce \/ (\E kind \in {"reply", "structured"} : Write(kind)) \/ Look \/ Send \/ Refuse

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ question \in {"open", "ended"}
  /\ waiting \in 0..Texts
  /\ seen \in 0..Texts
  /\ arrived \in 0..Texts
  /\ kinds \in [1..Texts -> {"none", "reply", "structured"}]

ThePersonSawWhatWentOut == \A one \in sent : one.text = one.saw

OneAnswerGoesOut == Cardinality(sent) <= 1

NoTextIsLost ==
  1..arrived \subseteq ({waiting} \cup {one.text : one \in sent} \cup asMessage \cup refused \cup replaced)

AReplacedTextHasANewerOne ==
  \A old \in replaced : \E new \in (old + 1)..arrived :
    new = waiting \/ new \in asMessage \/ new \in refused \/ new \in replaced \/ (\E one \in sent : one.text = new)

NoOlderTextWaitsAfterANewerOneWentOut ==
  waiting # None /\ question = "open" => \A text \in asMessage : text < waiting

AStructuredAnswerKeepsItsPlace == \A text \in replaced : kinds[text] = "reply"
====
