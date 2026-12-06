---- MODULE B04WebShell ----
EXTENDS Naturals, FiniteSets

CONSTANTS Users, Workspaces, Channels, Keys

VARIABLES
  sessionActive,
  servedShell,
  selectedChannel,
  pendingChannel,
  pendingKey,
  originalChannel,
  committedTarget

vars == <<
  sessionActive,
  servedShell,
  selectedChannel,
  pendingChannel,
  pendingKey,
  originalChannel,
  committedTarget
>>

WorkspaceOrNone == Workspaces \cup {"none"}
ChannelOrNone == Channels \cup {"none"}
KeyOrNone == Keys \cup {"none"}

MemberOf(u) ==
  IF u = "uA" THEN {"wsA"} ELSE {"wsB"}

TypeOK ==
  /\ sessionActive \in [Users -> BOOLEAN]
  /\ servedShell \in [Users -> WorkspaceOrNone]
  /\ selectedChannel \in [Users -> Channels]
  /\ pendingChannel \in [Users -> ChannelOrNone]
  /\ pendingKey \in [Users -> KeyOrNone]
  /\ originalChannel \in [Keys -> ChannelOrNone]
  /\ committedTarget \in [Keys -> ChannelOrNone]

NoUnauthRenderedShell ==
  \A u \in Users : (~sessionActive[u]) => (servedShell[u] = "none")

NoCrossTenantRenderedShell ==
  \A u \in Users : (servedShell[u] /= "none") => (servedShell[u] \in MemberOf(u))

RetryPreservesOriginalChannel ==
  \A k \in Keys : (committedTarget[k] /= "none") => (committedTarget[k] = originalChannel[k])

Init ==
  /\ sessionActive = [u \in Users |-> FALSE]
  /\ servedShell = [u \in Users |-> "none"]
  /\ selectedChannel = [u \in Users |-> "general"]
  /\ pendingChannel = [u \in Users |-> "none"]
  /\ pendingKey = [u \in Users |-> "none"]
  /\ originalChannel = [k \in Keys |-> "none"]
  /\ committedTarget = [k \in Keys |-> "none"]

SignIn(u) ==
  /\ u \in Users
  /\ ~sessionActive[u]
  /\ sessionActive' = [sessionActive EXCEPT ![u] = TRUE]
  /\ UNCHANGED <<servedShell, selectedChannel, pendingChannel, pendingKey, originalChannel, committedTarget>>

SignOutOrRevoke(u) ==
  /\ u \in Users
  /\ sessionActive[u]
  /\ sessionActive' = [sessionActive EXCEPT ![u] = FALSE]
  /\ servedShell' = [servedShell EXCEPT ![u] = "none"]
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<selectedChannel, originalChannel, committedTarget>>

RequestShell(u, w) ==
  /\ u \in Users
  /\ w \in Workspaces
  /\ IF sessionActive[u] /\ w \in MemberOf(u)
     THEN /\ servedShell[u] /= w
          /\ servedShell' = [servedShell EXCEPT ![u] = w]
     ELSE /\ servedShell[u] /= "none"
          /\ servedShell' = [servedShell EXCEPT ![u] = "none"]
  /\ UNCHANGED <<sessionActive, selectedChannel, pendingChannel, pendingKey, originalChannel, committedTarget>>

SwitchChannel(u, ch) ==
  /\ u \in Users
  /\ ch \in Channels
  /\ sessionActive[u]
  /\ servedShell[u] \in MemberOf(u)
  /\ selectedChannel[u] /= ch
  /\ selectedChannel' = [selectedChannel EXCEPT ![u] = ch]
  /\ UNCHANGED <<sessionActive, servedShell, pendingChannel, pendingKey, originalChannel, committedTarget>>

StartFailedSend(u, k) ==
  /\ u \in Users
  /\ k \in Keys
  /\ sessionActive[u]
  /\ servedShell[u] \in MemberOf(u)
  /\ pendingKey[u] = "none"
  /\ originalChannel[k] = "none"
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = selectedChannel[u]]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = k]
  /\ originalChannel' = [originalChannel EXCEPT ![k] = selectedChannel[u]]
  /\ UNCHANGED <<sessionActive, servedShell, selectedChannel, committedTarget>>

RetryPendingSend(u) ==
  /\ u \in Users
  /\ sessionActive[u]
  /\ pendingKey[u] \in Keys
  /\ LET k == pendingKey[u]
         target == pendingChannel[u]
     IN
     /\ IF committedTarget[k] = "none"
        THEN committedTarget' = [committedTarget EXCEPT ![k] = target]
        ELSE UNCHANGED committedTarget
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<sessionActive, servedShell, selectedChannel, originalChannel>>

DiscardPendingSend(u) ==
  /\ u \in Users
  /\ pendingKey[u] \in Keys
  /\ pendingChannel' = [pendingChannel EXCEPT ![u] = "none"]
  /\ pendingKey' = [pendingKey EXCEPT ![u] = "none"]
  /\ UNCHANGED <<sessionActive, servedShell, selectedChannel, originalChannel, committedTarget>>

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
