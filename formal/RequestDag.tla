---- MODULE RequestDag ----
EXTENDS Naturals, FiniteSets

Steps == 1..3
VARIABLES deps, state, count, due, token, lease, stale
vars == <<deps, state, count, due, token, lease, stale>>
Done == {i \in Steps : state[i] = "completed"}
Made == {i \in Steps : state[i] # "absent"}

Init ==
    /\ deps = [i \in Steps |-> {}]
    /\ state = [i \in Steps |-> "absent"]
    /\ count = [i \in Steps |-> 0]
    /\ due = {}
    /\ token = [i \in Steps |-> 0]
    /\ lease = [i \in Steps |-> 0]
    /\ stale = [i \in Steps |-> 0]

Create(i, parents) ==
    /\ i \notin Made
    /\ parents \subseteq Made
    /\ deps' = [deps EXCEPT ![i] = parents]
    /\ state' = [state EXCEPT ![i] = "requested"]
    /\ UNCHANGED <<count, due, token, lease, stale>>

Start(i) ==
    /\ state[i] = "requested"
    /\ deps[i] \subseteq Done
    /\ token[i] < 2
    /\ state' = [state EXCEPT ![i] = "accepted"]
    /\ token' = [token EXCEPT ![i] = @ + 1]
    /\ lease' = [lease EXCEPT ![i] = token[i] + 1]
    /\ UNCHANGED <<deps, count, due, stale>>

Complete(i) ==
    /\ state[i] = "accepted"
    /\ lease[i] = token[i]
    /\ state' = [state EXCEPT ![i] = "completed"]
    /\ lease' = [lease EXCEPT ![i] = 0]
    /\ count' = [j \in Steps |->
          IF state[j] = "requested" /\ i \in deps[j] /\ deps[j] \subseteq (Done \cup {i})
          THEN count[j] + 1 ELSE count[j]]
    /\ due' = due \cup {j \in Steps : state[j] = "requested" /\ deps[j] \ Done = {i}}
    /\ UNCHANGED <<deps, token, stale>>

Edit(i) ==
    /\ state[i] \in {"requested","accepted"}
    /\ state' = [state EXCEPT ![i] = "held"]
    /\ stale' = [stale EXCEPT ![i] = token[i]]
    /\ lease' = [lease EXCEPT ![i] = 0]
    /\ UNCHANGED <<deps, token, count, due>>

Resume(i) ==
    /\ state[i] = "held"
    /\ state' = [state EXCEPT ![i] = "requested"]
    /\ UNCHANGED <<deps, token, count, due, stale, lease>>

Next == (\E i \in Steps :
          (\E parents \in SUBSET Made : Create(i, parents))
          \/ Start(i) \/ Complete(i) \/ Edit(i) \/ Resume(i)) \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
TypeOK == /\ deps \in [Steps -> SUBSET Steps]
          /\ state \in [Steps -> {"absent","requested","accepted","held","completed"}]
          /\ token \in [Steps -> 0..2]
Acyclic == \A s \in SUBSET Made : s # {} => \E i \in s : deps[i] \cap s = {}
Gated == \A i \in Steps : state[i] \in {"accepted","completed"} => deps[i] \subseteq Done
Once == \A i \in Steps : count[i] = (IF i \in due THEN 1 ELSE 0)
Fenced == \A i \in Steps : lease[i] = 0 \/ (lease[i] > stale[i] /\ state[i] = "accepted")
====
