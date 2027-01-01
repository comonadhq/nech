---- MODULE NamedStack ----
CONSTANTS Runs, Stacks, First

VARIABLES set, command, phase, port, rows
vars == <<set, command, phase, port, rows>>

None == "none"
Names == Stacks \cup {None}

Init ==
    /\ set = [r \in Runs |-> None]
    /\ command = [r \in Runs |-> None]
    /\ phase = [r \in Runs |-> "idle"]
    /\ port = None
    /\ rows = [s \in Stacks |-> {}]

SetAddress(r, s) ==
    /\ phase[r] = "idle"
    /\ set[r] = None /\ command[r] = None
    /\ set' = [set EXCEPT ![r] = s]
    /\ UNCHANGED <<command, phase, port, rows>>

UseCommand(r, s) ==
    /\ phase[r] = "idle"
    /\ set[r] \in {None, s}
    /\ command[r] = None
    /\ command' = [command EXCEPT ![r] = s]
    /\ UNCHANGED <<set, phase, port, rows>>

Target(r) ==
    IF command[r] # None THEN command[r]
    ELSE IF set[r] # None THEN set[r] ELSE First

StopRun(r) ==
    /\ phase[r] = "idle"
    /\ set[r] = None /\ command[r] = None
    /\ phase' = [phase EXCEPT ![r] = "stopped"]
    /\ UNCHANGED <<set, command, port, rows>>

StartRun(r) ==
    /\ phase[r] = "idle"
    /\ (set[r] # None \/ command[r] # None)
    /\ phase' = [phase EXCEPT ![r] = "tests"]
    /\ UNCHANGED <<set, command, port, rows>>

StartBrowserRun(r) ==
    /\ phase[r] = "idle"
    /\ (set[r] # None \/ command[r] # None)
    /\ port = None
    /\ port' = IF port = None THEN r ELSE port
    /\ phase' = [phase EXCEPT ![r] = "browser"]
    /\ UNCHANGED <<set, command, rows>>

Write(r) ==
    /\ phase[r] = "tests"
    /\ rows' = [rows EXCEPT ![Target(r)] = @ \cup {r}]
    /\ UNCHANGED <<set, command, phase, port>>

WriteWithServer(r) ==
    /\ phase[r] = "browser"
    /\ port # None
    /\ rows' = [rows EXCEPT ![Target(port)] = @ \cup {r}]
    /\ UNCHANGED <<set, command, phase, port>>

EndRun(r) ==
    /\ phase[r] \in {"tests", "browser", "stopped"}
    /\ phase' = [phase EXCEPT ![r] = "ended"]
    /\ port' = IF port = r THEN None ELSE port
    /\ UNCHANGED <<set, command, rows>>

Next ==
    \/ \E r \in Runs, s \in Stacks : SetAddress(r, s) \/ UseCommand(r, s)
    \/ \E r \in Runs :
        \/ StopRun(r) \/ StartRun(r) \/ StartBrowserRun(r)
        \/ Write(r) \/ WriteWithServer(r) \/ EndRun(r)
    \/ (\A r \in Runs : phase[r] = "ended") /\ UNCHANGED vars
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ set \in [Runs -> Names] /\ command \in [Runs -> Names]
    /\ phase \in [Runs -> {"idle", "tests", "browser", "stopped", "ended"}]
    /\ port \in Runs \cup {None}
    /\ rows \in [Stacks -> SUBSET Runs]
NoRowWithoutAName ==
    \A s \in Stacks : \A r \in rows[s] : set[r] # None \/ command[r] # None
RowsOnlyInTheNamedStack ==
    \A s \in Stacks : \A r \in rows[s] :
        set[r] \in {None, s} /\ command[r] \in {None, s}
====
