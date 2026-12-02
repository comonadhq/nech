---- MODULE B02Rls ----
EXTENDS Naturals

CONSTANTS Workspaces, MaxWrites

VARIABLES
  txState,
  connRole,
  connWs,
  callerWs,
  revoked,
  writeLock,
  writesCommitted,
  leaked,
  committedAfterRevoke

vars == <<
  txState,
  connRole,
  connWs,
  callerWs,
  revoked,
  writeLock,
  writesCommitted,
  leaked,
  committedAfterRevoke
>>

TxStates == {"idle", "bound", "locked"}
Roles == {"unbound", "tenant", "worker"}
WsOrNone == Workspaces \cup {"none"}

TypeOK ==
  /\ txState \in TxStates
  /\ connRole \in Roles
  /\ connWs \in WsOrNone
  /\ callerWs \in WsOrNone
  /\ revoked \in [Workspaces -> BOOLEAN]
  /\ writeLock \in WsOrNone
  /\ writesCommitted \in 0..MaxWrites
  /\ leaked \in BOOLEAN
  /\ committedAfterRevoke \in BOOLEAN

NoStaleAuthorityAfterTx ==
  (txState = "idle") =>
    (connRole = "unbound" /\ connWs = "none" /\ callerWs = "none" /\ writeLock = "none")

NoCrossWorkspaceLeak ==
  /\ ~leaked
  /\ (txState /= "idle") => (connWs = callerWs /\ connWs \in Workspaces)

NoCommitAfterRevoke ==
  ~committedAfterRevoke

Init ==
  /\ txState = "idle"
  /\ connRole = "unbound"
  /\ connWs = "none"
  /\ callerWs = "none"
  /\ revoked = [ws \in Workspaces |-> FALSE]
  /\ writeLock = "none"
  /\ writesCommitted = 0
  /\ leaked = FALSE
  /\ committedAfterRevoke = FALSE

BeginBindWorkspace(ws) ==
  /\ txState = "idle"
  /\ ws \in Workspaces
  /\ txState' = "bound"
  /\ connRole' = "tenant"
  /\ connWs' = ws
  /\ callerWs' = ws
  /\ UNCHANGED <<revoked, writeLock, writesCommitted, leaked, committedAfterRevoke>>

BeginBindWorker(ws) ==
  /\ txState = "idle"
  /\ ws \in Workspaces
  /\ txState' = "bound"
  /\ connRole' = "worker"
  /\ connWs' = ws
  /\ callerWs' = ws
  /\ UNCHANGED <<revoked, writeLock, writesCommitted, leaked, committedAfterRevoke>>

UnboundQueryDenied ==
  /\ txState = "idle"
  /\ connRole = "unbound"
  /\ UNCHANGED vars

ReadTenant(targetWs) ==
  /\ txState \in {"bound", "locked"}
  /\ connRole = "tenant"
  /\ targetWs \in Workspaces
  /\ IF connWs = targetWs /\ ~revoked[targetWs]
     THEN leaked' = (leaked \/ (targetWs /= callerWs))
     ELSE UNCHANGED leaked
  /\ UNCHANGED <<txState, connRole, connWs, callerWs, revoked, writeLock, writesCommitted, committedAfterRevoke>>

AcquireWriteLock ==
  /\ txState = "bound"
  /\ connRole = "tenant"
  /\ connWs \in Workspaces
  /\ writesCommitted < MaxWrites
  /\ ~revoked[connWs]
  /\ writeLock = "none"
  /\ txState' = "locked"
  /\ writeLock' = connWs
  /\ UNCHANGED <<connRole, connWs, callerWs, revoked, writesCommitted, leaked, committedAfterRevoke>>

CommitWrite ==
  /\ txState = "locked"
  /\ connRole = "tenant"
  /\ connWs \in Workspaces
  /\ writesCommitted < MaxWrites
  /\ writesCommitted' = writesCommitted + 1
  /\ committedAfterRevoke' = (committedAfterRevoke \/ revoked[connWs])
  /\ txState' = "idle"
  /\ connRole' = "unbound"
  /\ connWs' = "none"
  /\ callerWs' = "none"
  /\ writeLock' = "none"
  /\ UNCHANGED <<revoked, leaked>>

CommitReadOnly ==
  /\ txState = "bound"
  /\ txState' = "idle"
  /\ connRole' = "unbound"
  /\ connWs' = "none"
  /\ callerWs' = "none"
  /\ writeLock' = "none"
  /\ UNCHANGED <<revoked, writesCommitted, leaked, committedAfterRevoke>>

RollbackTx ==
  /\ txState \in {"bound", "locked"}
  /\ txState' = "idle"
  /\ connRole' = "unbound"
  /\ connWs' = "none"
  /\ callerWs' = "none"
  /\ writeLock' = "none"
  /\ UNCHANGED <<revoked, writesCommitted, leaked, committedAfterRevoke>>

RevokeCredential(ws) ==
  /\ ws \in Workspaces
  /\ ~revoked[ws]
  /\ writeLock /= ws
  /\ revoked' = [revoked EXCEPT ![ws] = TRUE]
  /\ UNCHANGED <<txState, connRole, connWs, callerWs, writeLock, writesCommitted, leaked, committedAfterRevoke>>

Next ==
  \/ \E ws \in Workspaces : BeginBindWorkspace(ws)
  \/ \E ws \in Workspaces : BeginBindWorker(ws)
  \/ UnboundQueryDenied
  \/ \E targetWs \in Workspaces : ReadTenant(targetWs)
  \/ AcquireWriteLock
  \/ CommitWrite
  \/ CommitReadOnly
  \/ RollbackTx
  \/ \E ws \in Workspaces : RevokeCredential(ws)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(CommitWrite)
  /\ WF_vars(CommitReadOnly)
  /\ WF_vars(RollbackTx)

TransactionsAlwaysRelease ==
  []((txState /= "idle") => <>(txState = "idle"))

====
