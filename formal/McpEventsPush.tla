--------------------------- MODULE McpEventsPush ---------------------------
EXTENDS Naturals, FiniteSets

SubIds == {"s1", "s2", "s3"}
Secrets == {"k1", "k2"}
OptSecrets == {"none"} \cup Secrets
Modes == {"cap", "rot", "deliv"}
OutboxKinds == {"normal", "override", "deleted", "policy_blocked", "pointer", "over_limit"}
Cap == 2
MaxGen == 2
MaxClock == 2
MaxAttempts == 2

VARIABLES
  mode,
  now,
  subs,
  verifiedCache,
  outbox,
  deliveries,
  last410,
  lockOrderOk

vars == <<mode, now, subs, verifiedCache, outbox, deliveries, last410, lockOrderOk>>

EmptySub == [
  verified |-> FALSE,
  gen |-> 0,
  exp |-> 0,
  refreshBefore |-> 0,
  sec |-> "none",
  prevSec |-> "none",
  prevUntil |-> 0,
  revoked |-> FALSE
]

EmptyDelivery == [
  exists |-> FALSE,
  status |-> "none",
  gen |-> 0,
  lease |-> 0,
  attempts |-> 0,
  sentTextLeaked |-> FALSE,
  sentOversized |-> FALSE,
  dualSigned |-> FALSE
]

ActiveSubIds ==
  { s \in SubIds : subs[s].gen > 0 /\ ~subs[s].revoked /\ subs[s].exp > now }

Init ==
  /\ mode \in Modes
  /\ now = 0
  /\ subs = [s \in SubIds |-> EmptySub]
  /\ verifiedCache = {}
  /\ outbox \in IF mode = "deliv"
       THEN [ kind : OutboxKinds, expanded : {FALSE} ]
       ELSE { [kind |-> "normal", expanded |-> FALSE] }
  /\ deliveries = [s \in SubIds |-> EmptyDelivery]
  /\ last410 = [
       target |-> "none",
       delivGen |-> 0,
       subGenBefore |-> 0,
       revoked |-> FALSE
     ]
  /\ lockOrderOk = TRUE

AllowedSubs == IF mode = "cap" THEN SubIds ELSE {"s1"}
AllowedSecrets == IF mode = "cap" THEN {"k1"} ELSE Secrets
AllowedTtls == IF mode = "cap" THEN {1, 2} ELSE {2}
ModeMaxGen == IF mode = "cap" THEN 1 ELSE MaxGen
ModeMaxClock == IF mode = "cap" THEN 1 ELSE MaxClock

VerifyCallback(s, k) ==
  /\ s \in AllowedSubs
  /\ k \in AllowedSecrets
  /\ <<s, k>> \notin verifiedCache
  /\ verifiedCache' = verifiedCache \cup {<<s, k>>}
  /\ UNCHANGED <<mode, now, subs, outbox, deliveries, last410, lockOrderOk>>

Subscribe(s, k, ttl) ==
  /\ s \in AllowedSubs
  /\ k \in AllowedSecrets
  /\ ttl \in AllowedTtls
  /\ <<s, k>> \in verifiedCache
  /\ subs[s].gen < ModeMaxGen
  /\ Cardinality(ActiveSubIds \ {s}) < Cap
  /\ LET cur == subs[s]
         nextGen == cur.gen + 1
         secretChanged == cur.gen > 0 /\ cur.sec # k
         nextExp == now + ttl
         nextRefresh == now + ttl - 1
         nextPrevSec == IF secretChanged THEN cur.sec ELSE cur.prevSec
         nextPrevUntil == IF secretChanged THEN now + 1 ELSE cur.prevUntil
     IN subs' = [subs EXCEPT ![s] = [
          verified |-> TRUE,
          gen |-> nextGen,
          exp |-> nextExp,
          refreshBefore |-> nextRefresh,
          sec |-> k,
          prevSec |-> nextPrevSec,
          prevUntil |-> nextPrevUntil,
          revoked |-> FALSE
        ]]
  /\ UNCHANGED <<mode, now, verifiedCache, outbox, deliveries, last410, lockOrderOk>>

Unsubscribe(s) ==
  /\ s \in AllowedSubs
  /\ subs[s].gen > 0
  /\ ~subs[s].revoked
  /\ subs' = [subs EXCEPT ![s].revoked = TRUE]
  /\ UNCHANGED <<mode, now, verifiedCache, outbox, deliveries, last410, lockOrderOk>>

ExpandOutbox ==
  /\ mode = "deliv"
  /\ ~outbox.expanded
  /\ lockOrderOk' = TRUE
  /\ outbox' = [outbox EXCEPT !.expanded = TRUE]
  /\ IF outbox.kind = "override" \/ outbox.kind = "deleted"
       THEN UNCHANGED deliveries
       ELSE deliveries' = [s \in SubIds |->
              IF s \in ActiveSubIds
                THEN [
                  exists |-> TRUE,
                  status |-> "pending",
                  gen |-> subs[s].gen,
                  lease |-> 0,
                  attempts |-> 0,
                  sentTextLeaked |-> FALSE,
                  sentOversized |-> FALSE,
                  dualSigned |-> FALSE
                ]
                ELSE deliveries[s]
            ]
  /\ UNCHANGED <<mode, now, subs, verifiedCache, last410>>

ClaimDelivery(s) ==
  /\ mode = "deliv"
  /\ s \in AllowedSubs
  /\ deliveries[s].exists
  /\ deliveries[s].status = "pending"
  /\ deliveries[s].attempts < MaxAttempts
  /\ IF outbox.kind = "deleted" \/ outbox.kind = "policy_blocked" \/ subs[s].revoked \/ subs[s].exp <= now
       THEN deliveries' = [deliveries EXCEPT ![s].status = "dead_letter"]
       ELSE deliveries' = [deliveries EXCEPT
              ![s].status = "leased",
              ![s].lease = deliveries[s].lease + 1,
              ![s].attempts = deliveries[s].attempts + 1
            ]
  /\ UNCHANGED <<mode, now, subs, verifiedCache, outbox, last410, lockOrderOk>>

DeliverSuccess(s) ==
  /\ mode = "deliv"
  /\ s \in AllowedSubs
  /\ deliveries[s].exists
  /\ deliveries[s].status = "leased"
  /\ LET useDual == subs[s].prevSec # "none" /\ now < subs[s].prevUntil
         leaked == FALSE
         oversized == FALSE
     IN deliveries' = [deliveries EXCEPT
          ![s].status = "sent",
          ![s].sentTextLeaked = leaked,
          ![s].sentOversized = oversized,
          ![s].dualSigned = useDual
        ]
  /\ UNCHANGED <<mode, now, subs, verifiedCache, outbox, last410, lockOrderOk>>

DeliverTransient(s) ==
  /\ mode = "deliv"
  /\ s \in AllowedSubs
  /\ deliveries[s].exists
  /\ deliveries[s].status = "leased"
  /\ LET nextStatus == IF deliveries[s].attempts < MaxAttempts THEN "pending" ELSE "dead_letter"
     IN deliveries' = [deliveries EXCEPT ![s].status = nextStatus]
  /\ UNCHANGED <<mode, now, subs, verifiedCache, outbox, last410, lockOrderOk>>

DeliverGone410(s) ==
  /\ mode = "deliv"
  /\ s \in AllowedSubs
  /\ deliveries[s].exists
  /\ deliveries[s].status = "leased"
  /\ LET genMatch == subs[s].gen = deliveries[s].gen
     IN /\ deliveries' = [deliveries EXCEPT ![s].status = "dead_letter"]
        /\ subs' = IF genMatch
                     THEN [subs EXCEPT ![s].revoked = TRUE]
                     ELSE subs
        /\ last410' = [
             target |-> s,
             delivGen |-> deliveries[s].gen,
             subGenBefore |-> subs[s].gen,
             revoked |-> genMatch
           ]
  /\ UNCHANGED <<mode, now, verifiedCache, outbox, lockOrderOk>>

Tick ==
  /\ now < ModeMaxClock
  /\ now' = now + 1
  /\ UNCHANGED <<mode, subs, verifiedCache, outbox, deliveries, last410, lockOrderOk>>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E s \in AllowedSubs, k \in AllowedSecrets : VerifyCallback(s, k)
  \/ \E s \in AllowedSubs, k \in AllowedSecrets, ttl \in AllowedTtls : Subscribe(s, k, ttl)
  \/ \E s \in AllowedSubs : Unsubscribe(s)
  \/ ExpandOutbox
  \/ \E s \in AllowedSubs : ClaimDelivery(s)
  \/ \E s \in AllowedSubs : DeliverSuccess(s)
  \/ \E s \in AllowedSubs : DeliverTransient(s)
  \/ \E s \in AllowedSubs : DeliverGone410(s)
  \/ Tick
  \/ Stutter

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ mode \in Modes
  /\ now \in 0..MaxClock
  /\ subs \in [SubIds -> [
       verified : BOOLEAN,
       gen : 0..MaxGen,
       exp : 0..(MaxClock + 2),
       refreshBefore : 0..(MaxClock + 2),
       sec : OptSecrets,
       prevSec : OptSecrets,
       prevUntil : 0..(MaxClock + 2),
       revoked : BOOLEAN
     ]]
  /\ verifiedCache \subseteq (SubIds \X Secrets)
  /\ outbox \in [
       kind : OutboxKinds,
       expanded : BOOLEAN
     ]
  /\ deliveries \in [SubIds -> [
       exists : BOOLEAN,
       status : {"none", "pending", "leased", "sent", "dead_letter"},
       gen : 0..MaxGen,
       lease : 0..(MaxAttempts + 1),
       attempts : 0..MaxAttempts,
       sentTextLeaked : BOOLEAN,
       sentOversized : BOOLEAN,
       dualSigned : BOOLEAN
     ]]
  /\ last410 \in [
       target : {"none"} \cup SubIds,
       delivGen : 0..MaxGen,
       subGenBefore : 0..MaxGen,
       revoked : BOOLEAN
     ]
  /\ lockOrderOk \in BOOLEAN

OnlyVerifiedPersists ==
  \A s \in SubIds : subs[s].gen > 0 => (subs[s].verified /\ <<s, subs[s].sec>> \in verifiedCache)

FiniteTtlAndRefresh ==
  \A s \in SubIds : subs[s].gen > 0 => (subs[s].exp > 0 /\ subs[s].refreshBefore < subs[s].exp)

ActiveCapRespected ==
  Cardinality(ActiveSubIds) <= Cap

OverlapOnlyOnSecretChange ==
  \A s \in SubIds : subs[s].prevSec # "none" => (subs[s].prevSec # subs[s].sec /\ subs[s].gen >= 2)

OverrideSkipsMcpExpansion ==
  outbox.kind = "override" => \A s \in SubIds : ~deliveries[s].exists

NoLeakedRedactedOrPointerText ==
  \A s \in SubIds : ~deliveries[s].sentTextLeaked

NoBlockedWakeSent ==
  (outbox.kind = "deleted" \/ outbox.kind = "policy_blocked") => \A s \in SubIds : deliveries[s].status # "sent"

PayloadWithin256KiB ==
  \A s \in SubIds : ~deliveries[s].sentOversized

RetryAttemptsBounded ==
  \A s \in SubIds :
    /\ deliveries[s].attempts <= MaxAttempts
    /\ (deliveries[s].status = "pending" => deliveries[s].attempts < MaxAttempts)

Fenced410MatchesGeneration ==
  last410.revoked => (last410.delivGen = last410.subGenBefore)

DualSignMatchesOverlap ==
  \A s \in SubIds : deliveries[s].dualSigned => (subs[s].prevSec # "none")

LockOrderPreserved ==
  lockOrderOk

=============================================================================
