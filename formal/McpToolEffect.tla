---- MODULE McpToolEffect ----
VARIABLES method, guest, does, stated, hints, asked, step

vars == <<method, guest, does, stated, hints, asked, step>>

Harmful == {"changes", "opens"}

HintsOf(effect) ==
  [readOnly |-> effect = "reads",
   destructive |-> effect \in Harmful,
   openWorld |-> effect = "opens"]

WorstHints == [readOnly |-> FALSE, destructive |-> TRUE, openWorld |-> TRUE]

Init ==
  /\ method \in {"GET", "OTHER"}
  /\ guest \in BOOLEAN
  /\ does \in {"reads", "adds", "changes", "opens"}
  /\ stated = "none"
  /\ hints = WorstHints
  /\ asked = FALSE
  /\ step = "write"

WriteDoor ==
  /\ step = "write"
  /\ stated' \in {"none", "adds", "changes", "opens"}
  /\ step' = "check"
  /\ UNCHANGED <<method, guest, does, hints, asked>>

Compile ==
  /\ step = "check"
  /\ step' = IF (stated = "none") = (method = "GET") THEN "test" ELSE "refused"
  /\ UNCHANGED <<method, guest, does, stated, hints, asked>>

RunTests ==
  /\ step = "test"
  /\ step' = IF \/ stated = "none" /\ does # "reads"
                \/ stated = "adds" /\ does \in Harmful
                \/ does = "opens" /\ stated # "opens"
             THEN "refused" ELSE "list"
  /\ UNCHANGED <<method, guest, does, stated, hints, asked>>

ListTool ==
  /\ step = "list"
  /\ hints' = HintsOf(CASE stated = "none" -> "reads"
                        [] stated = "adds" /\ guest -> "opens"
                        [] OTHER -> stated)
  /\ step' = "call"
  /\ UNCHANGED <<method, guest, does, stated, asked>>

ClientDecides ==
  /\ step = "call"
  /\ asked' = hints.destructive
  /\ step' = "done"
  /\ UNCHANGED <<method, guest, does, stated, hints>>

Rest ==
  /\ step \in {"refused", "done"}
  /\ UNCHANGED vars

Next == WriteDoor \/ Compile \/ RunTests \/ ListTool \/ ClientDecides \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ stated \in {"none", "adds", "changes", "opens"}
  /\ hints \in [readOnly : BOOLEAN, destructive : BOOLEAN, openWorld : BOOLEAN]
  /\ asked \in BOOLEAN
  /\ step \in {"write", "check", "test", "refused", "list", "call", "done"}

AReadingToolChangesNothing == step \in {"call", "done"} /\ hints.readOnly => does = "reads"

AHarmfulToolSaysSo == step \in {"call", "done"} /\ does \in Harmful => hints.destructive

AnOpeningToolSaysSo == step \in {"call", "done"} /\ does = "opens" => hints.openWorld

HintsAgree == ~(hints.readOnly /\ (hints.destructive \/ hints.openWorld))

APersonIsAskedBeforeHarm == step = "done" /\ does \in Harmful => asked

AGuestIsAskedBeforeItSends == step = "done" /\ guest /\ does # "reads" => asked
====
