-------------------- MODULE B09OutboxDeliveryInbox --------------------
EXTENDS Naturals, FiniteSets

CONSTANTS
  Targets,
  Workers,
  Appenders,
  MaxAttempts,
  MaxRedrive

VARIABLES
  outbox,
  expanded,
  dstatus,
  token,
  attempts,
  leaseLive,
  ttlExpired,
  revoked,
  redrives,
  wTarget,
  wToken,
  rows,
  dupRow,
  staleApplied,
  claimedAfterRevoke,
  missed,
  inboxLock,
  nextCursor,
  aState,
  aCursor,
  committed,
  pollPos,
  skippedCursor

vars == <<
  outbox,
  expanded,
  dstatus,
  token,
  attempts,
  leaseLive,
  ttlExpired,
  revoked,
  redrives,
  wTarget,
  wToken,
  rows,
  dupRow,
  staleApplied,
  claimedAfterRevoke,
  missed,
  inboxLock,
  nextCursor,
  aState,
  aCursor,
  committed,
  pollPos,
  skippedCursor
>>

MaxToken == (MaxAttempts + 1) * (MaxRedrive + 1)
OutboxStatuses == {"pending", "processing", "delivered", "dead_letter"}
DeliveryStatuses == {"none", "pending", "leased", "sent", "dead_letter"}
Outcomes == {"sent", "transient", "terminal"}
AppenderStates == {"idle", "allocated", "committed"}
MaxCursor == Cardinality(Appenders)

Agg(ds) ==
  LET present == {t \in Targets : ds[t] # "none"}
  IN IF present = {}
     THEN "delivered"
     ELSE IF \E t \in present : ds[t] \in {"pending", "leased"}
          THEN "processing"
          ELSE IF \E t \in present : ds[t] = "dead_letter"
               THEN "dead_letter"
               ELSE "delivered"

Init ==
  /\ outbox = "pending"
  /\ expanded = FALSE
  /\ dstatus = [t \in Targets |-> "none"]
  /\ token = [t \in Targets |-> 0]
  /\ attempts = [t \in Targets |-> 0]
  /\ leaseLive = [t \in Targets |-> FALSE]
  /\ ttlExpired = [t \in Targets |-> FALSE]
  /\ revoked = [t \in Targets |-> FALSE]
  /\ redrives = [t \in Targets |-> 0]
  /\ wTarget = [w \in Workers |-> "none"]
  /\ wToken = [w \in Workers |-> 0]
  /\ rows = {}
  /\ dupRow = FALSE
  /\ staleApplied = FALSE
  /\ claimedAfterRevoke = FALSE
  /\ missed = {}
  /\ inboxLock = FALSE
  /\ nextCursor = 1
  /\ aState = [a \in Appenders |-> "idle"]
  /\ aCursor = [a \in Appenders |-> 0]
  /\ committed = {}
  /\ pollPos = 0
  /\ skippedCursor = FALSE

Expand ==
  /\ ~expanded
  /\ outbox = "pending"
  /\ \A a \in Appenders : aState[a] = "committed"
  /\ pollPos = MaxCursor
  /\ LET T == {t \in Targets : ~revoked[t]}
         nextDs == [t \in Targets |-> IF t \in T THEN "pending" ELSE "none"]
     IN /\ dstatus' = nextDs
        /\ outbox' = Agg(nextDs)
        /\ expanded' = TRUE
        /\ missed' = {t \in Targets : ~revoked[t]} \ T
  /\ UNCHANGED <<
       token, attempts, leaseLive, ttlExpired, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

ClaimLease(w, t) ==
  /\ expanded
  /\ w \in Workers
  /\ t \in Targets
  /\ wTarget[w] = "none"
  /\ (dstatus[t] = "pending" \/ (dstatus[t] = "leased" /\ ~leaseLive[t]))
  /\ ~revoked[t]
  /\ ~ttlExpired[t]
  /\ attempts[t] < MaxAttempts
  /\ LET takeover == dstatus[t] = "leased"
         newToken == token[t] + 1
         nextDs == [dstatus EXCEPT ![t] = "leased"]
     IN /\ IF takeover
           THEN /\ rows' = rows \cup {<<t, token[t]>>}
                /\ dupRow' = (dupRow \/ (<<t, token[t]>> \in rows))
           ELSE UNCHANGED <<rows, dupRow>>
        /\ dstatus' = nextDs
        /\ outbox' = Agg(nextDs)
        /\ token' = [token EXCEPT ![t] = newToken]
        /\ attempts' = [attempts EXCEPT ![t] = @ + 1]
        /\ leaseLive' = [leaseLive EXCEPT ![t] = TRUE]
        /\ wTarget' = [wTarget EXCEPT ![w] = t]
        /\ wToken' = [wToken EXCEPT ![w] = newToken]
        /\ claimedAfterRevoke' = (claimedAfterRevoke \/ revoked[t])
  /\ UNCHANGED <<
       expanded, ttlExpired, revoked, redrives, staleApplied, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

ClaimDeadLetter(t) ==
  /\ expanded
  /\ t \in Targets
  /\ (dstatus[t] = "pending" \/ (dstatus[t] = "leased" /\ ~leaseLive[t]))
  /\ (revoked[t] \/ ttlExpired[t] \/ attempts[t] = MaxAttempts)
  /\ LET takeover == dstatus[t] = "leased"
         newToken == token[t] + 1
         newRows ==
           IF takeover
           THEN {<<t, token[t]>>, <<t, newToken>>}
           ELSE {<<t, newToken>>}
         nextDs == [dstatus EXCEPT ![t] = "dead_letter"]
     IN /\ rows' = rows \cup newRows
        /\ dupRow' = (dupRow \/ ((newRows \cap rows) # {}))
        /\ token' = [token EXCEPT ![t] = newToken]
        /\ dstatus' = nextDs
        /\ leaseLive' = [leaseLive EXCEPT ![t] = FALSE]
        /\ outbox' = Agg(nextDs)
  /\ UNCHANGED <<
       expanded, attempts, ttlExpired, revoked, redrives,
       wTarget, wToken, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

Complete(w, r) ==
  /\ w \in Workers
  /\ r \in Outcomes
  /\ wTarget[w] # "none"
  /\ LET t == wTarget[w]
         ok == wToken[w] = token[t] /\ dstatus[t] = "leased"
         nextStatus ==
           IF r = "sent"
           THEN "sent"
           ELSE IF r = "terminal" \/ attempts[t] = MaxAttempts \/ ttlExpired[t]
                THEN "dead_letter"
                ELSE "pending"
         nextDs == [dstatus EXCEPT ![t] = nextStatus]
     IN /\ IF ok
           THEN /\ rows' = rows \cup {<<t, token[t]>>}
                /\ dupRow' = (dupRow \/ (<<t, token[t]>> \in rows))
                /\ dstatus' = nextDs
                /\ leaseLive' = [leaseLive EXCEPT ![t] = FALSE]
                /\ outbox' = Agg(nextDs)
                /\ staleApplied' = (staleApplied \/ (wToken[w] # token[t]))
           ELSE UNCHANGED <<outbox, dstatus, leaseLive, rows, dupRow, staleApplied>>
        /\ wTarget' = [wTarget EXCEPT ![w] = "none"]
        /\ wToken' = [wToken EXCEPT ![w] = 0]
  /\ UNCHANGED <<
       expanded, token, attempts, ttlExpired, revoked, redrives,
       claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

Expire(t) ==
  /\ t \in Targets
  /\ dstatus[t] = "leased"
  /\ leaseLive[t]
  /\ leaseLive' = [leaseLive EXCEPT ![t] = FALSE]
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, ttlExpired, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

TtlExpire(t) ==
  /\ expanded
  /\ t \in Targets
  /\ dstatus[t] \in {"pending", "leased"}
  /\ ~ttlExpired[t]
  /\ ttlExpired' = [ttlExpired EXCEPT ![t] = TRUE]
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, leaseLive, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

Revoke(t) ==
  /\ t \in Targets
  /\ pollPos = MaxCursor
  /\ (~expanded \/ dstatus[t] \in {"pending", "leased", "dead_letter"})
  /\ ~revoked[t]
  /\ revoked' = [revoked EXCEPT ![t] = TRUE]
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, leaseLive, ttlExpired, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

Redrive(t) ==
  /\ expanded
  /\ t \in Targets
  /\ dstatus[t] = "dead_letter"
  /\ ~revoked[t]
  /\ \A u \in Targets : redrives[u] = 0
  /\ redrives[t] < MaxRedrive
  /\ LET nextDs == [dstatus EXCEPT ![t] = "pending"]
     IN /\ dstatus' = nextDs
        /\ outbox' = Agg(nextDs)
  /\ attempts' = [attempts EXCEPT ![t] = 0]
  /\ ttlExpired' = [ttlExpired EXCEPT ![t] = FALSE]
  /\ redrives' = [redrives EXCEPT ![t] = @ + 1]
  /\ UNCHANGED <<
       expanded, token, leaseLive, revoked,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, pollPos, skippedCursor
     >>

Allocate(a) ==
  /\ a \in Appenders
  /\ aState[a] = "idle"
  /\ ~inboxLock
  /\ inboxLock' = TRUE
  /\ aState' = [aState EXCEPT ![a] = "allocated"]
  /\ aCursor' = [aCursor EXCEPT ![a] = nextCursor]
  /\ nextCursor' = nextCursor + 1
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, leaseLive, ttlExpired, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       committed, pollPos, skippedCursor
     >>

Finish(a) ==
  /\ a \in Appenders
  /\ aState[a] = "allocated"
  /\ aState' = [aState EXCEPT ![a] = "committed"]
  /\ committed' = committed \cup {aCursor[a]}
  /\ skippedCursor' = (skippedCursor \/ (aCursor[a] <= pollPos))
  /\ inboxLock' = FALSE
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, leaseLive, ttlExpired, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       nextCursor, aCursor, pollPos
     >>

Poll ==
  /\ \E c \in committed : c > pollPos
  /\ LET maxVisible == CHOOSE m \in committed : \A c \in committed : c <= m
     IN pollPos' = maxVisible
  /\ UNCHANGED <<
       outbox, expanded, dstatus, token, attempts, leaseLive, ttlExpired, revoked, redrives,
       wTarget, wToken, rows, dupRow, staleApplied, claimedAfterRevoke, missed,
       inboxLock, nextCursor, aState, aCursor, committed, skippedCursor
     >>

StutterTerminal ==
  /\ expanded
  /\ \A t \in Targets : dstatus[t] \in {"none", "sent", "dead_letter"}
  /\ \A w \in Workers : wTarget[w] = "none"
  /\ \A a \in Appenders : aState[a] = "committed"
  /\ pollPos = MaxCursor
  /\ UNCHANGED vars

Next ==
  \/ Expand
  \/ \E w \in Workers, t \in Targets : ClaimLease(w, t)
  \/ \E t \in Targets : ClaimDeadLetter(t)
  \/ \E w \in Workers, r \in Outcomes : Complete(w, r)
  \/ \E t \in Targets : Expire(t)
  \/ \E t \in Targets : TtlExpire(t)
  \/ \E t \in Targets : Revoke(t)
  \/ \E t \in Targets : Redrive(t)
  \/ \E a \in Appenders : Allocate(a)
  \/ \E a \in Appenders : Finish(a)
  \/ Poll
  \/ StutterTerminal

Spec ==
  Init
  /\ [][Next]_vars
  /\ WF_vars(Expand)
  /\ (\A t \in Targets : WF_vars(ClaimDeadLetter(t)))
  /\ (\A t \in Targets : WF_vars(Expire(t)))
  /\ (\A w \in Workers : WF_vars(\E r \in Outcomes : Complete(w, r)))
  /\ (\A t \in Targets : SF_vars(\E w \in Workers : ClaimLease(w, t)))
  /\ (\A a \in Appenders : WF_vars(Allocate(a)))
  /\ (\A a \in Appenders : WF_vars(Finish(a)))
  /\ WF_vars(Poll)

TypeOK ==
  /\ outbox \in OutboxStatuses
  /\ expanded \in BOOLEAN
  /\ dstatus \in [Targets -> DeliveryStatuses]
  /\ token \in [Targets -> 0..MaxToken]
  /\ attempts \in [Targets -> 0..MaxAttempts]
  /\ leaseLive \in [Targets -> BOOLEAN]
  /\ ttlExpired \in [Targets -> BOOLEAN]
  /\ revoked \in [Targets -> BOOLEAN]
  /\ redrives \in [Targets -> 0..MaxRedrive]
  /\ wTarget \in [Workers -> Targets \cup {"none"}]
  /\ wToken \in [Workers -> 0..MaxToken]
  /\ rows \subseteq (Targets \X (1..MaxToken))
  /\ dupRow \in BOOLEAN
  /\ staleApplied \in BOOLEAN
  /\ claimedAfterRevoke \in BOOLEAN
  /\ missed \subseteq Targets
  /\ inboxLock \in BOOLEAN
  /\ nextCursor \in 1..(MaxCursor + 1)
  /\ aState \in [Appenders -> AppenderStates]
  /\ aCursor \in [Appenders -> 0..MaxCursor]
  /\ committed \subseteq (1..MaxCursor)
  /\ pollPos \in 0..MaxCursor
  /\ skippedCursor \in BOOLEAN

StaleFenceRejected == ~staleApplied

NoDuplicateAttemptRow == ~dupRow

SingleActiveLease ==
  \A t \in Targets :
    dstatus[t] = "leased" =>
      Cardinality({w \in Workers : wTarget[w] = t /\ wToken[w] = token[t]}) <= 1

BoundedAttemptsOrTtl ==
  \A t \in Targets : attempts[t] <= MaxAttempts

NoDeliveryAfterRevoke == ~claimedAfterRevoke

ExpandedCoversActive == missed = {}

MonotonicInboxCursor == ~skippedCursor

OutboxMatchesDeliveries ==
  expanded => (outbox = Agg(dstatus))

ExplicitRedriveOnly ==
  [][\A t \in Targets :
    (dstatus[t] = "dead_letter" /\ dstatus'[t] # "dead_letter") =>
      (dstatus'[t] = "pending" /\ redrives'[t] = redrives[t] + 1 /\ ~revoked[t])]_vars

CursorNeverRegresses == [][pollPos' >= pollPos]_vars

EventualTerminalOrDelivered ==
  <>(outbox \in {"delivered", "dead_letter"}
     /\ \A t \in Targets : dstatus[t] \in {"none", "sent", "dead_letter"}
     /\ pollPos = MaxCursor)

=============================================================================
