---- MODULE ServerTiming ----
EXTENDS Naturals

Reads == {"one", "two"}
Most == 2

VARIABLES caller, status, step, waits, sent, counted, shown

vars == <<caller, status, step, waits, sent, counted, shown>>

Init ==
  /\ caller \in [Reads -> {"person", "AI"}]
  /\ status \in [Reads -> {"ok", "refused"}]
  /\ step = [r \in Reads |-> "idle"]
  /\ waits = [r \in Reads |-> FALSE]
  /\ sent = [r \in Reads |-> 0]
  /\ counted = [r \in Reads |-> 0]
  /\ shown = [r \in Reads |-> FALSE]

Begin(r) ==
  /\ step[r] = "idle"
  /\ step' = [step EXCEPT ![r] = "runs"]
  /\ UNCHANGED <<caller, status, waits, sent, counted, shown>>

SendStatement(r) ==
  /\ step[r] = "runs"
  /\ ~waits[r]
  /\ sent[r] < Most
  /\ waits' = [waits EXCEPT ![r] = TRUE]
  /\ sent' = [sent EXCEPT ![r] = @ + 1]
  /\ UNCHANGED <<caller, status, step, counted, shown>>

EndStatement(r) ==
  /\ step[r] = "runs"
  /\ waits[r]
  /\ waits' = [waits EXCEPT ![r] = FALSE]
  /\ counted' = [counted EXCEPT ![r] = @ + 1]
  /\ UNCHANGED <<caller, status, step, sent, shown>>

Answer(r) ==
  /\ step[r] = "runs"
  /\ ~waits[r]
  /\ step' = [step EXCEPT ![r] = "done"]
  /\ shown' = [shown EXCEPT ![r] = status[r] = "ok" /\ caller[r] = "person"]
  /\ UNCHANGED <<caller, status, waits, sent, counted>>

Rest ==
  /\ \A r \in Reads : step[r] = "done"
  /\ UNCHANGED vars

Next ==
  \/ \E r \in Reads : Begin(r) \/ SendStatement(r) \/ EndStatement(r) \/ Answer(r)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in [Reads -> {"idle", "runs", "done"}]
  /\ waits \in [Reads -> BOOLEAN]
  /\ sent \in [Reads -> 0..Most]
  /\ counted \in [Reads -> 0..(Most * 2)]
  /\ shown \in [Reads -> BOOLEAN]

OnlyAPersonSeesTime == \A r \in Reads : shown[r] => caller[r] = "person"

NoTimeInARefusal == \A r \in Reads : shown[r] => status[r] = "ok"

EachReadCountsItsOwn == \A r \in Reads : step[r] = "done" => counted[r] = sent[r]
====
