---- MODULE MessageFiles ----
EXTENDS FiniteSets

CONSTANTS Messages, None

VARIABLES step, asked, owns, seen, told, uses, file, lock

vars == <<step, asked, owns, seen, told, uses, file, lock>>

Fact == "fact"
Sessions == Messages \cup {Fact}

Init ==
  /\ step = [s \in Sessions |-> "start"]
  /\ asked \in [Messages -> BOOLEAN]
  /\ owns \in [Messages -> BOOLEAN]
  /\ seen = [m \in Messages |-> {}]
  /\ told = [s \in Sessions |-> "nothing"]
  /\ uses = Messages
  /\ file = "open"
  /\ lock = None

LockFile(s) ==
  /\ step[s] = "start"
  /\ lock = None
  /\ lock' = s
  /\ step' = [step EXCEPT ![s] = "locked"]
  /\ UNCHANGED <<asked, owns, seen, told, uses, file>>

ReadUses(m) ==
  /\ step[m] = "locked"
  /\ seen' = [seen EXCEPT ![m] = uses \ {m}]
  /\ step' = [step EXCEPT ![m] = "read"]
  /\ UNCHANGED <<asked, owns, told, uses, file, lock>>

DeleteMessage(m) ==
  /\ step[m] = "read"
  /\ LET goes == asked[m] /\ owns[m] /\ seen[m] = {} /\ file = "open"
     IN /\ file' = IF goes THEN "closed" ELSE file
        /\ told' = [told EXCEPT ![m] = IF goes THEN "gone" ELSE "stays"]
  /\ uses' = uses \ {m}
  /\ lock' = None
  /\ step' = [step EXCEPT ![m] = "done"]
  /\ UNCHANGED <<asked, owns, seen>>

UseFile ==
  /\ step[Fact] = "locked"
  /\ uses' = IF file = "open" THEN uses \cup {Fact} ELSE uses
  /\ told' = [told EXCEPT ![Fact] = IF file = "open" THEN "saved" ELSE "refused"]
  /\ lock' = None
  /\ step' = [step EXCEPT ![Fact] = "done"]
  /\ UNCHANGED <<asked, owns, seen, file>>

Rest ==
  /\ \A s \in Sessions : step[s] = "done"
  /\ UNCHANGED vars

Next ==
  \/ UseFile
  \/ Rest
  \/ \E s \in Sessions : LockFile(s)
  \/ \E m \in Messages : ReadUses(m) \/ DeleteMessage(m)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in [Sessions -> {"start", "locked", "read", "done"}]
  /\ asked \in [Messages -> BOOLEAN]
  /\ owns \in [Messages -> BOOLEAN]
  /\ seen \in [Messages -> SUBSET Sessions]
  /\ told \in [Sessions -> {"nothing", "gone", "stays", "saved", "refused"}]
  /\ uses \subseteq Sessions
  /\ file \in {"open", "closed"}
  /\ lock \in Sessions \cup {None}

UsedFileStaysOpen == file = "closed" => uses = {}

FileGoesOnlyWhenAsked == file = "closed" => \E m \in Messages : told[m] = "gone" /\ asked[m] /\ owns[m]

NoFileStaysBehind ==
  (\A m \in Messages : step[m] = "done" /\ asked[m] /\ owns[m]) /\ uses = {} => file = "closed"
====
