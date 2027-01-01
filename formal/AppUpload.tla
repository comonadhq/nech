---- MODULE AppUpload ----
EXTENDS Naturals, FiniteSets

Starts == {1, 2, 3}

VARIABLES address, line, files, isDeleted

vars == <<address, line, files, isDeleted>>

Init ==
  /\ address = [start \in Starts |-> "none"]
  /\ line = [start \in Starts |-> "still"]
  /\ files = {}
  /\ isDeleted = FALSE

CloseOpen(addresses) ==
  [start \in Starts |-> IF addresses[start] = "open" THEN "closed" ELSE addresses[start]]

Start(start) ==
  /\ address[start] = "none"
  /\ ~isDeleted
  /\ address' = [CloseOpen(address) EXCEPT ![start] = IF files = {} THEN "open" ELSE "names the file"]
  /\ UNCHANGED <<line, files, isDeleted>>

Send(start) ==
  /\ address[start] = "open"
  /\ line[start] = "still"
  /\ line' = [line EXCEPT ![start] = "sends"]
  /\ UNCHANGED <<address, files, isDeleted>>

BreakLine(start) ==
  /\ line[start] = "sends"
  /\ line' = [line EXCEPT ![start] = "still"]
  /\ UNCHANGED <<address, files, isDeleted>>

Store(start) ==
  /\ line[start] = "sends"
  /\ address[start] = "open"
  /\ files' = files \cup {start}
  /\ address' = [address EXCEPT ![start] = "used"]
  /\ line' = [line EXCEPT ![start] = "ended"]
  /\ UNCHANGED isDeleted

Refuse(start) ==
  /\ line[start] = "sends"
  /\ address[start] /= "open"
  /\ line' = [line EXCEPT ![start] = "ended"]
  /\ UNCHANGED <<address, files, isDeleted>>

Delete ==
  /\ ~isDeleted
  /\ isDeleted' = TRUE
  /\ address' = CloseOpen(address)
  /\ files' = {}
  /\ UNCHANGED line

Rest ==
  /\ isDeleted
  /\ \A start \in Starts : line[start] /= "sends"
  /\ UNCHANGED vars

Next ==
  \/ Rest
  \/ Delete
  \/ \E start \in Starts :
       \/ Start(start)
       \/ Send(start)
       \/ BreakLine(start)
       \/ Store(start)
       \/ Refuse(start)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A start \in Starts : WF_vars(Refuse(start))

TypeOK ==
  /\ address \in [Starts -> {"none", "open", "closed", "used", "names the file"}]
  /\ line \in [Starts -> {"still", "sends", "ended"}]
  /\ files \subseteq Starts
  /\ isDeleted \in BOOLEAN

OneFileForOneKey == Cardinality(files) <= 1

OneOpenAddress == Cardinality({start \in Starts : address[start] = "open"}) <= 1

AStoredFileNeedsNoByte == files /= {} => \A start \in Starts : address[start] /= "open"

NothingStaysAfterDelete == isDeleted => files = {}

ARefusedLineEnds == \A start \in Starts :
  (line[start] = "sends" /\ address[start] = "closed") ~> (line[start] /= "sends")
====
