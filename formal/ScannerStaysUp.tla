---- MODULE ScannerStaysUp ----
EXTENDS Naturals

MemoryOfMachine == 3
MemoryOfList == 2
MemoryOfListTest == 1
Files == {"a clean file", "a virus"}

VARIABLES image, lists, clamav, socket, server, script, download, file, verdict

vars == <<image, lists, clamav, socket, server, script, download, file, verdict>>

InMemory(count) == MemoryOfList * count + (IF download = "is tested" THEN MemoryOfListTest ELSE 0)
IsRunning == image = "runs"

Init ==
  /\ image = "none"
  /\ lists = 0
  /\ clamav = "off"
  /\ socket = FALSE
  /\ server = "off"
  /\ script = "off"
  /\ download = "none"
  /\ file \in Files
  /\ verdict = "none"

Build(got) ==
  /\ image \in {"none", "refused"}
  /\ image' = IF got = "all lists" THEN "runs" ELSE "refused"
  /\ download' = IF got = "all lists" THEN "none" ELSE "misses the main list"
  /\ UNCHANGED <<lists, clamav, socket, server, script, file, verdict>>

Start ==
  /\ IsRunning
  /\ script \in {"off", "ended"}
  /\ script' = "waits for the socket"
  /\ clamav' = "starts"
  /\ lists' = 1
  /\ socket' = FALSE
  /\ server' = "off"
  /\ download' = "none"
  /\ UNCHANGED <<image, file, verdict>>

OpenSocket ==
  /\ clamav = "starts"
  /\ clamav' = "ready"
  /\ socket' = TRUE
  /\ UNCHANGED <<image, lists, server, script, download, file, verdict>>

StartServer ==
  /\ script = "waits for the socket"
  /\ socket
  /\ script' = "watches"
  /\ server' = "up"
  /\ UNCHANGED <<image, lists, clamav, socket, download, file, verdict>>

TestNewList ==
  /\ script = "watches"
  /\ clamav \in {"ready", "reloads"}
  /\ download = "none"
  /\ download' = "is tested"
  /\ UNCHANGED <<image, lists, clamav, socket, server, script, file, verdict>>

KeepNewList ==
  /\ download = "is tested"
  /\ download' = "is new"
  /\ UNCHANGED <<image, lists, clamav, socket, server, script, file, verdict>>

Reload ==
  /\ clamav = "ready"
  /\ download = "is new"
  /\ clamav' = "reloads"
  /\ lists' = 1
  /\ download' = "none"
  /\ UNCHANGED <<image, socket, server, script, file, verdict>>

EndReload ==
  /\ clamav = "reloads"
  /\ clamav' = "ready"
  /\ lists' = 1
  /\ UNCHANGED <<image, socket, server, script, download, file, verdict>>

KillClamav ==
  /\ clamav \in {"ready", "reloads"}
  /\ clamav' = "ended"
  /\ lists' = 0
  /\ UNCHANGED <<image, socket, server, script, download, file, verdict>>

KillServer ==
  /\ server = "up"
  /\ server' = "ended"
  /\ UNCHANGED <<image, lists, clamav, socket, script, download, file, verdict>>

EndWithPart ==
  /\ script = "watches"
  /\ clamav = "ended" \/ server = "ended"
  /\ script' = "ended"
  /\ UNCHANGED <<image, lists, clamav, socket, server, download, file, verdict>>

Send ==
  /\ server = "up"
  /\ verdict \in {"none", "try again"}
  /\ verdict' = "waits"
  /\ UNCHANGED <<image, lists, clamav, socket, server, script, download, file>>

Answer ==
  /\ verdict = "waits"
  /\ server = "up"
  /\ clamav = "ready"
  /\ verdict' = IF file = "a virus" THEN "infected" ELSE "clean"
  /\ UNCHANGED <<image, lists, clamav, socket, server, script, download, file>>

AnswerWithoutClamav ==
  /\ verdict = "waits"
  /\ clamav = "ended" \/ server = "ended" \/ script = "ended"
  /\ verdict' = "try again"
  /\ UNCHANGED <<image, lists, clamav, socket, server, script, download, file>>

Rest ==
  /\ script = "watches only the server"
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ \E got \in {"all lists", "a part of the lists"} : Build(got)
  \/ Start
  \/ OpenSocket
  \/ StartServer
  \/ TestNewList
  \/ KeepNewList
  \/ Reload
  \/ EndReload
  \/ KillClamav
  \/ KillServer
  \/ EndWithPart
  \/ Send
  \/ Answer
  \/ AnswerWithoutClamav

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Start)
  /\ WF_vars(OpenSocket)
  /\ WF_vars(StartServer)
  /\ WF_vars(EndWithPart)

TypeOK ==
  /\ image \in {"none", "refused", "runs"}
  /\ lists \in 0..2
  /\ clamav \in {"off", "starts", "ready", "reloads", "ended"}
  /\ socket \in BOOLEAN
  /\ server \in {"off", "up", "ended"}
  /\ script \in {"off", "waits for the socket", "watches", "watches only the server", "ended"}
  /\ download \in {"none", "misses the main list", "is tested", "is new"}
  /\ file \in Files
  /\ verdict \in {"none", "waits", "clean", "infected", "try again"}

MemoryFits == InMemory(lists) <= MemoryOfMachine

NoVirusIsClean == verdict = "clean" => file = "a clean file"

OnlyAFullImageRuns == IsRunning => download /= "misses the main list"

ScannerComesBack ==
  /\ (clamav = "ended") ~> (clamav = "ready")
  /\ (server = "ended") ~> (server = "up")
====
