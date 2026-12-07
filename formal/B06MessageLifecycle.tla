---- MODULE B06MessageLifecycle ----
EXTENDS Naturals, FiniteSets

CONSTANTS MaxSeq

VARIABLES
  headSeq,
  msgState,
  msgParent,
  msgRevisions,
  msgMentionsPresent,
  msgSearchable,
  lastReadSeq,
  inboxRead

vars == <<
  headSeq,
  msgState,
  msgParent,
  msgRevisions,
  msgMentionsPresent,
  msgSearchable,
  lastReadSeq,
  inboxRead
>>

Seqs == 1..MaxSeq
MsgStates == {"absent", "live", "deleted"}
ParentDomain == 0..MaxSeq

TypeOK ==
  /\ headSeq \in 0..MaxSeq
  /\ msgState \in [Seqs -> MsgStates]
  /\ msgParent \in [Seqs -> ParentDomain]
  /\ msgRevisions \in [Seqs -> 0..2]
  /\ msgMentionsPresent \in [Seqs -> BOOLEAN]
  /\ msgSearchable \in [Seqs -> BOOLEAN]
  /\ lastReadSeq \in 0..MaxSeq
  /\ inboxRead \in [Seqs -> BOOLEAN]

SingleLevelThreads ==
  \A s \in Seqs :
    msgParent[s] /= 0 =>
      /\ msgParent[s] < s
      /\ msgState[msgParent[s]] \in {"live", "deleted"}
      /\ msgParent[msgParent[s]] = 0

DeletedRedaction ==
  \A s \in Seqs :
    msgState[s] = "deleted" =>
      /\ msgMentionsPresent[s] = FALSE
      /\ msgSearchable[s] = FALSE

CursorBoundedAndSynced ==
  /\ lastReadSeq <= headSeq
  /\ \A s \in Seqs :
       (s <= lastReadSeq) => inboxRead[s] = TRUE

RevisionsBounded ==
  \A s \in Seqs :
    (msgState[s] = "absent") => msgRevisions[s] = 0

Init ==
  /\ headSeq = 0
  /\ msgState = [s \in Seqs |-> "absent"]
  /\ msgParent = [s \in Seqs |-> 0]
  /\ msgRevisions = [s \in Seqs |-> 0]
  /\ msgMentionsPresent = [s \in Seqs |-> FALSE]
  /\ msgSearchable = [s \in Seqs |-> FALSE]
  /\ lastReadSeq = 0
  /\ inboxRead = [s \in Seqs |-> FALSE]

AppendTopLevel ==
  /\ headSeq < MaxSeq
  /\ LET next == headSeq + 1 IN
     /\ headSeq' = next
     /\ msgState' = [msgState EXCEPT ![next] = "live"]
     /\ msgParent' = [msgParent EXCEPT ![next] = 0]
     /\ msgRevisions' = msgRevisions
     /\ msgMentionsPresent' = [msgMentionsPresent EXCEPT ![next] = TRUE]
     /\ msgSearchable' = [msgSearchable EXCEPT ![next] = TRUE]
     /\ UNCHANGED <<lastReadSeq, inboxRead>>

AppendThreadReply(root) ==
  /\ headSeq < MaxSeq
  /\ root \in Seqs
  /\ root <= headSeq
  /\ msgState[root] = "live"
  /\ msgParent[root] = 0
  /\ LET next == headSeq + 1 IN
     /\ headSeq' = next
     /\ msgState' = [msgState EXCEPT ![next] = "live"]
     /\ msgParent' = [msgParent EXCEPT ![next] = root]
     /\ msgRevisions' = msgRevisions
     /\ msgMentionsPresent' = [msgMentionsPresent EXCEPT ![next] = TRUE]
     /\ msgSearchable' = [msgSearchable EXCEPT ![next] = TRUE]
     /\ UNCHANGED <<lastReadSeq, inboxRead>>

EditMessage(s) ==
  /\ s \in Seqs
  /\ msgState[s] = "live"
  /\ msgRevisions[s] < 2
  /\ msgRevisions' = [msgRevisions EXCEPT ![s] = @ + 1]
  /\ UNCHANGED <<headSeq, msgState, msgParent, msgMentionsPresent, msgSearchable, lastReadSeq, inboxRead>>

DeleteMessage(s) ==
  /\ s \in Seqs
  /\ msgState[s] = "live"
  /\ msgState' = [msgState EXCEPT ![s] = "deleted"]
  /\ msgMentionsPresent' = [msgMentionsPresent EXCEPT ![s] = FALSE]
  /\ msgSearchable' = [msgSearchable EXCEPT ![s] = FALSE]
  /\ UNCHANGED <<headSeq, msgParent, msgRevisions, lastReadSeq, inboxRead>>

MarkRead(target) ==
  /\ target \in 0..headSeq
  /\ LET nextCursor == IF target > lastReadSeq THEN target ELSE lastReadSeq IN
     /\ lastReadSeq' = nextCursor
     /\ inboxRead' = [s \in Seqs |-> IF s <= nextCursor THEN TRUE ELSE inboxRead[s]]
     /\ UNCHANGED <<headSeq, msgState, msgParent, msgRevisions, msgMentionsPresent, msgSearchable>>

MarkReadToHead ==
  /\ lastReadSeq < headSeq
  /\ lastReadSeq' = headSeq
  /\ inboxRead' = [s \in Seqs |-> IF s <= headSeq THEN TRUE ELSE inboxRead[s]]
  /\ UNCHANGED <<headSeq, msgState, msgParent, msgRevisions, msgMentionsPresent, msgSearchable>>

Next ==
  \/ AppendTopLevel
  \/ \E r \in Seqs : AppendThreadReply(r)
  \/ \E s \in Seqs : EditMessage(s)
  \/ \E s \in Seqs : DeleteMessage(s)
  \/ \E t \in 0..MaxSeq : MarkRead(t)
  \/ MarkReadToHead

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(MarkReadToHead)

UnreadEventuallyCleared ==
  [](lastReadSeq < headSeq => <>(lastReadSeq = headSeq))

====
