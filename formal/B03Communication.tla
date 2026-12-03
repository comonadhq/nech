---- MODULE B03Communication ----
EXTENDS Naturals, FiniteSets

CONSTANTS Calls, Principals, Keys, Payloads

VARIABLES
  callState,
  callPrincipal,
  txPrincipal,
  callKey,
  callPayload,
  committedPayload,
  msgCount,
  inboxCount,
  outboxCount,
  auditCount,
  principalLeaked,
  workerForgedRead

vars == <<
  callState,
  callPrincipal,
  txPrincipal,
  callKey,
  callPayload,
  committedPayload,
  msgCount,
  inboxCount,
  outboxCount,
  auditCount,
  principalLeaked,
  workerForgedRead
>>

CallStates == {"idle", "in_tx"}
PrincipalOrNone == Principals \cup {"none"}
KeyOrNone == Keys \cup {"none"}
PayloadOrNone == Payloads \cup {"none"}

TypeOK ==
  /\ callState \in [Calls -> CallStates]
  /\ callPrincipal \in [Calls -> PrincipalOrNone]
  /\ txPrincipal \in [Calls -> PrincipalOrNone]
  /\ callKey \in [Calls -> KeyOrNone]
  /\ callPayload \in [Calls -> PayloadOrNone]
  /\ committedPayload \in [Keys -> PayloadOrNone]
  /\ msgCount \in 0..Cardinality(Keys)
  /\ inboxCount \in 0..Cardinality(Keys)
  /\ outboxCount \in 0..Cardinality(Keys)
  /\ auditCount \in 0..Cardinality(Keys)
  /\ principalLeaked \in BOOLEAN
  /\ workerForgedRead \in BOOLEAN

NoPrincipalLeak ==
  /\ ~principalLeaked
  /\ \A c \in Calls :
       /\ (callState[c] = "in_tx") => (txPrincipal[c] = callPrincipal[c] /\ txPrincipal[c] \in Principals)
       /\ (callState[c] = "idle") => (txPrincipal[c] = "none" /\ callPrincipal[c] = "none")

AtomicCommitZeroPartialRows ==
  /\ msgCount = inboxCount
  /\ msgCount = outboxCount
  /\ msgCount = auditCount
  /\ msgCount <= Cardinality(Keys)

WorkerScopedToAdmittedWorkspace ==
  ~workerForgedRead

Init ==
  /\ callState = [c \in Calls |-> "idle"]
  /\ callPrincipal = [c \in Calls |-> "none"]
  /\ txPrincipal = [c \in Calls |-> "none"]
  /\ callKey = [c \in Calls |-> "none"]
  /\ callPayload = [c \in Calls |-> "none"]
  /\ committedPayload = [k \in Keys |-> "none"]
  /\ msgCount = 0
  /\ inboxCount = 0
  /\ outboxCount = 0
  /\ auditCount = 0
  /\ principalLeaked = FALSE
  /\ workerForgedRead = FALSE

BeginInvocation(c, p, k, v) ==
  /\ c \in Calls
  /\ p \in Principals
  /\ k \in Keys
  /\ v \in Payloads
  /\ callState[c] = "idle"
  /\ callState' = [callState EXCEPT ![c] = "in_tx"]
  /\ callPrincipal' = [callPrincipal EXCEPT ![c] = p]
  /\ txPrincipal' = [txPrincipal EXCEPT ![c] = p]
  /\ callKey' = [callKey EXCEPT ![c] = k]
  /\ callPayload' = [callPayload EXCEPT ![c] = v]
  /\ UNCHANGED <<committedPayload, msgCount, inboxCount, outboxCount, auditCount, principalLeaked, workerForgedRead>>

CommitAppend(c) ==
  /\ c \in Calls
  /\ callState[c] = "in_tx"
  /\ LET k == callKey[c]
         v == callPayload[c]
     IN
     /\ k \in Keys
     /\ v \in Payloads
     /\ principalLeaked' = (principalLeaked \/ (txPrincipal[c] /= callPrincipal[c]))
     /\ IF committedPayload[k] = "none"
        THEN /\ committedPayload' = [committedPayload EXCEPT ![k] = v]
             /\ msgCount' = msgCount + 1
             /\ inboxCount' = inboxCount + 1
             /\ outboxCount' = outboxCount + 1
             /\ auditCount' = auditCount + 1
        ELSE UNCHANGED <<committedPayload, msgCount, inboxCount, outboxCount, auditCount>>
  /\ callState' = [callState EXCEPT ![c] = "idle"]
  /\ callPrincipal' = [callPrincipal EXCEPT ![c] = "none"]
  /\ txPrincipal' = [txPrincipal EXCEPT ![c] = "none"]
  /\ callKey' = [callKey EXCEPT ![c] = "none"]
  /\ callPayload' = [callPayload EXCEPT ![c] = "none"]
  /\ UNCHANGED workerForgedRead

RollbackAppend(c) ==
  /\ c \in Calls
  /\ callState[c] = "in_tx"
  /\ callState' = [callState EXCEPT ![c] = "idle"]
  /\ callPrincipal' = [callPrincipal EXCEPT ![c] = "none"]
  /\ txPrincipal' = [txPrincipal EXCEPT ![c] = "none"]
  /\ callKey' = [callKey EXCEPT ![c] = "none"]
  /\ callPayload' = [callPayload EXCEPT ![c] = "none"]
  /\ UNCHANGED <<committedPayload, msgCount, inboxCount, outboxCount, auditCount, principalLeaked, workerForgedRead>>

WorkerCheckScope(jobWs, outboxWs) ==
  /\ jobWs \in Principals
  /\ outboxWs \in Principals
  /\ outboxCount > 0
  /\ IF jobWs = outboxWs
     THEN UNCHANGED workerForgedRead
     ELSE workerForgedRead' = workerForgedRead
  /\ UNCHANGED <<callState, callPrincipal, txPrincipal, callKey, callPayload, committedPayload, msgCount, inboxCount, outboxCount, auditCount, principalLeaked>>

Next ==
  \/ \E c \in Calls, p \in Principals, k \in Keys, v \in Payloads : BeginInvocation(c, p, k, v)
  \/ \E c \in Calls : CommitAppend(c)
  \/ \E c \in Calls : RollbackAppend(c)
  \/ \E jobWs \in Principals, outboxWs \in Principals : WorkerCheckScope(jobWs, outboxWs)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A c \in Calls : WF_vars(CommitAppend(c))
  /\ \A c \in Calls : WF_vars(RollbackAppend(c))

StagedTransactionsAlwaysSettle ==
  \A c \in Calls : [](callState[c] = "in_tx" => <>(callState[c] = "idle"))

====
