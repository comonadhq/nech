---- MODULE FilePlaces ----
EXTENDS FiniteSets, Naturals

Workspaces == {"north", "south", "west"}
Callers == {"alice", "her AI", "bob", "a guest"}
WorkspaceOf ==
  [caller \in Callers |-> IF caller = "bob" THEN "south" ELSE IF caller = "a guest" THEN "west" ELSE "north"]
Calls == {1, 2, 3}
Places == 2
PlacesOfOneWorkspace == 1

VARIABLES step, owner

vars == <<step, owner>>

Holding == {call \in Calls : step[call] = "holds"}
HeldInWorkspace(workspace) ==
  Cardinality({call \in Holding : WorkspaceOf[owner[call]] = workspace})
IsFreeFor(caller) ==
  /\ Cardinality(Holding) < Places
  /\ HeldInWorkspace(WorkspaceOf[caller]) < PlacesOfOneWorkspace

Init ==
  /\ step = [call \in Calls |-> "arrived"]
  /\ owner \in [Calls -> Callers]

Take(call) ==
  /\ step[call] \in {"arrived", "waits"}
  /\ Cardinality(Holding) < Places
  /\ HeldInWorkspace(WorkspaceOf[owner[call]]) < PlacesOfOneWorkspace
  /\ step' = [step EXCEPT ![call] = "holds"]
  /\ UNCHANGED owner

Wait(call) ==
  /\ step[call] = "arrived"
  /\ ~IsFreeFor(owner[call])
  /\ step' = [step EXCEPT ![call] = "waits"]
  /\ UNCHANGED owner

GiveUp(call) ==
  /\ step[call] = "waits"
  /\ step' = [step EXCEPT ![call] = "refused"]
  /\ UNCHANGED owner

End(call, how) ==
  /\ step[call] = "holds"
  /\ step' = [step EXCEPT ![call] = how]
  /\ UNCHANGED owner

Rest ==
  /\ \A call \in Calls : step[call] \notin {"arrived", "waits", "holds"}
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E call \in Calls :
    \/ Take(call)
    \/ Wait(call)
    \/ GiveUp(call)
    \/ \E how \in {"answered", "refused", "broke off", "took too long"} : End(call, how)

Spec == Init /\ [][Next]_vars /\ \A call \in Calls : WF_vars(Take(call) \/ Wait(call) \/ GiveUp(call)) /\ WF_vars(\E how \in {"answered", "refused", "broke off", "took too long"} : End(call, how))

TypeOK ==
  /\ step \in [Calls -> {"arrived", "waits", "holds", "answered", "refused", "broke off", "took too long"}]
  /\ owner \in [Calls -> Callers]

NoMoreFilesThanPlaces == Cardinality(Holding) <= Places

OneWorkspaceLeavesAPlace ==
  \A workspace \in Workspaces : HeldInWorkspace(workspace) <= PlacesOfOneWorkspace

EachPlaceComesBack == <>[](Holding = {})
====
