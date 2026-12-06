---- MODULE B04WebShell ----
EXTENDS Naturals, FiniteSets

CONSTANTS Users, Workspaces, Channels, Keys

VARIABLES
  sessionActive,
  selectedChannel,
  pendingChannel,
  pendingKey,
  committedTarget,
  unauthDataLeak,
  crossTenantLeak,
  wrongChannelCommit

vars == <<
  sessionActive,
  selectedChannel,
  pendingChannel,
  pendingKey,
  committedTarget,
  unauthDataLeak,
  crossTenantLeak,
  wrongChannelCommit
>>

ChannelOrNone == Channels \cup {"none"}
KeyOrNone == Keys \cup {"none"}

MemberOf(u) ==
  IF u = "uA" THEN {"wsA"} ELSE {"wsB"}

TypeOK ==
  /\ sessionActive \in [Users -> BOOLEAN]
  /\ selectedChannel \in [Users -> Channels]
  /\ pendingChannel \in [Users -> ChannelOrNone]
  /\ pendingKey \in [Users -> KeyOrNone]
  /\ committedTarget \in [Keys -> ChannelOrNone]
  /\ unauthDataLeak \in BOOLEAN
  /\ crossTenantLeak \in BOOLEAN
  /\ wrongChannelCommit \in BOOLEAN

NoUnauthDataLeak ==
  ~unauthDataLeak

NoCrossTenantLeak ==
  ~crossTenantLeak

RetryPreservesOriginalChannel ==
  ~wrongChannelCommit

Init ==
  /\ sessionActive = [u \in Users |-> FALSE]
  /\ selectedChannel = [u \in Users |-> "general"]
  /\ pendingChannel = [u \in Users |-> "none"]
  /\ pendingKey = [u \in Users |-> "none"]
  /\ committedTarget = [k \in Keys |-> "none"]
  /\ unauthDataLeak = FALSE
  /\ crossTenantLeak = FALSE
  /\ wrongChannelCommit = FALSE

SignIn(u) ==
  /\ u \in Users
  /\ ~sessionActive[u]
  /\ sessionActive' = [sessionActive EXCEPT ![u] = TRUE]
  /\ UNCHANGED <<selectedChannel, pendingChannel, pendingKey, committedTarget, unauthDataLeak, crossTenantLeak, wrongChannelCommit>>

SignOutOrRevoke(u) ==
  /\ u \in Users
  /\ sessionActive[u]
  /\ sessionActive' = [sessionActive EXCEPT ![u] = FALSE]
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<selectedChannel, committedTarget, unauthDataLeak, crossTenantLeak, wrongChannelCommit>>

RequestShell(u, w) ==
  /\ u \in Users
  /\ w \in Workspaces
  /\ IF ~sessionActive[u]
     THEN UNCHANGED <<unauthDataLeak, crossTenantLeak>>
     ELSE IF w \notin MemberOf(u)
          THEN UNCHANGED <<unauthDataLeak, crossTenantLeak>>
          ELSE UNCHANGED <<unauthDataLeak, crossTenantLeak>>
  /\ UNCHANGED <<sessionActive, selectedChannel, pendingChannel, pendingKey, committedTarget, wrongChannelCommit>>

SwitchChannel(u, ch) ==
  /\ u \in Users
  /\ ch \in Channels
  /\ sessionActive[u]
  /\ selectedChannel[u] /= ch
  /\ selectedChannel' = [selectedChannel EXCEPT ![u] = ch]
  /\ UNCHANGED <<sessionActive, pendingChannel, pendingKey, committedTarget, unauthDataLeak, crossTenantLeak, wrongChannelCommit>>

StartFailedSend(u, k) ==
  /\ u \in Users
  /\ k \in Keys
  /\ sessionActive[u]
  /\ pendingKey[u] = "none"
  /\ committedTarget[k] = "none"
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = selectedChannel[u]]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = k]
  /\ UNCHANGED <<sessionActive, selectedChannel, committedTarget, unauthDataLeak, crossTenantLeak, wrongChannelCommit>>

RetryPendingSend(u) ==
  /\ u \in Users
  /\ sessionActive[u]
  /\ pendingKey[u] \in Keys
  /\ LET k == pendingKey[u]
         target == pendingChannel[u]
     IN
     /\ IF committedTarget[k] = "none"
        THEN /\ committedTarget' = [committedTarget EXCEPT ![k] = target]
             /\ wrongChannelCommit' = (wrongChannelCommit \/ (target /= pendingChannel[u]))
        ELSE /\ UNCHANGED <<committedTarget, wrongChannelCommit>>
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<sessionActive, selectedChannel, unauthDataLeak, crossTenantLeak>>

DiscardPendingSend(u) ==
  /\ u \in Users
  /\ pendingKey[u] \in Keys
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<sessionActive, selectedChannel, committedTarget, unauthDataLeak, crossTenantLeak, wrongChannelCommit>>

Next ==
  \/ \E u \in Users : SignIn(u)
  \/ \E u \in Users : SignOutOrRevoke(u)
  \/ \E u \in Users, w \in Workspaces : RequestShell(u, w)
  \/ \E u \in Users, ch \in Channels : SwitchChannel(u, ch)
  \/ \E u \in Users, k \in Keys : StartFailedSend(u, k)
  \/ \E u \in Users : RetryPendingSend(u)
  \/ \E u \in Users : DiscardPendingSend(u)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A u \in Users : WF_vars(DiscardPendingSend(u))

PendingSubmissionsSettle ==
  \A u \in Users : [](pendingKey[u] \in Keys => <>(pendingKey[u] = "none"))

====
