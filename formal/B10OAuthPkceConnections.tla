-------------------- MODULE B10OAuthPkceConnections --------------------
EXTENDS Naturals, FiniteSets

CONSTANTS
  Clients,
  OwnerClient,
  MaxGen

VARIABLES
  connActive,
  codeState,
  familyRevoked,
  revokedBy,
  gen,
  refreshState,
  accessState,
  tokenKind,
  grantedScope,
  mcpAccepted

vars == <<
  connActive,
  codeState,
  familyRevoked,
  revokedBy,
  gen,
  refreshState,
  accessState,
  tokenKind,
  grantedScope,
  mcpAccepted
>>

CodeStates == {"unused", "exchanged", "burned"}
RefreshStates == {"none", "live", "rotated", "revoked"}
AccessStates == {"none", "live", "shortened", "revoked"}
TokenKinds == {"none", "mcp", "pat"}
Revokers == {"none", "replay_code", "replay_refresh", "admin"} \cup Clients
ScopeLevels == 0..2

RevokeAllRefresh(rs) ==
  [g \in 1..MaxGen |-> IF rs[g] = "none" THEN "none" ELSE "revoked"]

RevokeAllAccess(as) ==
  [g \in 1..MaxGen |-> IF as[g] = "none" THEN "none" ELSE "revoked"]

Init ==
  /\ connActive = TRUE
  /\ codeState = "unused"
  /\ familyRevoked = FALSE
  /\ revokedBy = "none"
  /\ gen = 0
  /\ refreshState = [g \in 1..MaxGen |-> "none"]
  /\ accessState = [g \in 1..MaxGen |-> "none"]
  /\ tokenKind = [g \in 1..MaxGen |-> "none"]
  /\ grantedScope = [g \in 1..MaxGen |-> 0]
  /\ mcpAccepted = {}

ExchangeCodeValid(c) ==
  /\ c = OwnerClient
  /\ codeState = "unused"
  /\ connActive
  /\ codeState' = "exchanged"
  /\ gen' = 1
  /\ refreshState' = [refreshState EXCEPT ![1] = "live"]
  /\ accessState' = [accessState EXCEPT ![1] = "live"]
  /\ tokenKind' = [tokenKind EXCEPT ![1] = "mcp"]
  /\ grantedScope' = [grantedScope EXCEPT ![1] = 2]
  /\ UNCHANGED <<connActive, familyRevoked, revokedBy, mcpAccepted>>

ExchangeCodeInvalid(c) ==
  /\ c \in Clients
  /\ codeState = "unused"
  /\ codeState' = "burned"
  /\ UNCHANGED <<
       connActive, familyRevoked, revokedBy, gen,
       refreshState, accessState, tokenKind, grantedScope, mcpAccepted
     >>

ReplayCode ==
  /\ codeState = "exchanged"
  /\ ~familyRevoked
  /\ familyRevoked' = TRUE
  /\ revokedBy' = "replay_code"
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ mcpAccepted' = {}
  /\ UNCHANGED <<connActive, codeState, gen, tokenKind, grantedScope>>

RefreshValid(c, nextScope) ==
  /\ c = OwnerClient
  /\ gen > 0
  /\ gen < MaxGen
  /\ ~familyRevoked
  /\ connActive
  /\ refreshState[gen] = "live"
  /\ nextScope \in 1..grantedScope[gen]
  /\ LET nextG == gen + 1
     IN /\ gen' = nextG
        /\ refreshState' = [refreshState EXCEPT ![gen] = "rotated", ![nextG] = "live"]
        /\ accessState' = [accessState EXCEPT ![gen] = "shortened", ![nextG] = "live"]
        /\ tokenKind' = [tokenKind EXCEPT ![nextG] = "mcp"]
        /\ grantedScope' = [grantedScope EXCEPT ![nextG] = nextScope]
  /\ UNCHANGED <<connActive, codeState, familyRevoked, revokedBy, mcpAccepted>>

RefreshEscalateDenied(c, nextScope) ==
  /\ c = OwnerClient
  /\ gen > 0
  /\ ~familyRevoked
  /\ connActive
  /\ refreshState[gen] = "live"
  /\ nextScope \in ScopeLevels
  /\ nextScope > grantedScope[gen]
  /\ UNCHANGED vars

RefreshReplay(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ refreshState[g] = "rotated"
  /\ ~familyRevoked
  /\ familyRevoked' = TRUE
  /\ revokedBy' = "replay_refresh"
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ mcpAccepted' = {}
  /\ UNCHANGED <<connActive, codeState, gen, tokenKind, grantedScope>>

ClientRevoke(c) ==
  /\ c \in Clients
  /\ gen > 0
  /\ ~familyRevoked
  /\ IF c = OwnerClient
     THEN /\ familyRevoked' = TRUE
          /\ revokedBy' = c
          /\ refreshState' = RevokeAllRefresh(refreshState)
          /\ accessState' = RevokeAllAccess(accessState)
          /\ mcpAccepted' = {}
     ELSE /\ UNCHANGED <<familyRevoked, revokedBy, refreshState, accessState, mcpAccepted>>
  /\ UNCHANGED <<connActive, codeState, gen, tokenKind, grantedScope>>

AdminRevokeCredential(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ accessState[g] \in {"live", "shortened"}
  /\ familyRevoked' = TRUE
  /\ revokedBy' = "admin"
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ mcpAccepted' = {}
  /\ UNCHANGED <<connActive, codeState, gen, tokenKind, grantedScope>>

RevokeConnection ==
  /\ connActive
  /\ connActive' = FALSE
  /\ mcpAccepted' = {}
  /\ UNCHANGED <<
       codeState, familyRevoked, revokedBy, gen,
       refreshState, accessState, tokenKind, grantedScope
     >>

CallMcp(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ IF connActive /\ accessState[g] \in {"live", "shortened"}
     THEN mcpAccepted' = mcpAccepted \cup {g}
     ELSE mcpAccepted' = mcpAccepted \ {g}
  /\ UNCHANGED <<
       connActive, codeState, familyRevoked, revokedBy, gen,
       refreshState, accessState, tokenKind, grantedScope
     >>

AttemptRotateMcpAsPat(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ accessState[g] \in {"live", "shortened"}
  /\ IF tokenKind[g] = "pat"
     THEN tokenKind' = [tokenKind EXCEPT ![g] = "pat"]
     ELSE UNCHANGED tokenKind
  /\ UNCHANGED <<
       connActive, codeState, familyRevoked, revokedBy, gen,
       refreshState, accessState, grantedScope, mcpAccepted
     >>

StutterTerminal ==
  /\ (familyRevoked \/ ~connActive \/ codeState = "burned")
  /\ UNCHANGED vars

Next ==
  \/ \E c \in Clients : ExchangeCodeValid(c)
  \/ \E c \in Clients : ExchangeCodeInvalid(c)
  \/ ReplayCode
  \/ \E c \in Clients, s \in ScopeLevels : RefreshValid(c, s)
  \/ \E c \in Clients, s \in ScopeLevels : RefreshEscalateDenied(c, s)
  \/ \E g \in 1..MaxGen : RefreshReplay(g)
  \/ \E c \in Clients : ClientRevoke(c)
  \/ \E g \in 1..MaxGen : AdminRevokeCredential(g)
  \/ RevokeConnection
  \/ \E g \in 1..MaxGen : CallMcp(g)
  \/ \E g \in 1..MaxGen : AttemptRotateMcpAsPat(g)
  \/ StutterTerminal

Spec ==
  Init
  /\ [][Next]_vars
  /\ WF_vars(ExchangeCodeValid(OwnerClient))
  /\ WF_vars(\E g \in 1..MaxGen : AdminRevokeCredential(g))
  /\ WF_vars(RevokeConnection)

TypeOK ==
  /\ connActive \in BOOLEAN
  /\ codeState \in CodeStates
  /\ familyRevoked \in BOOLEAN
  /\ revokedBy \in Revokers
  /\ gen \in 0..MaxGen
  /\ refreshState \in [1..MaxGen -> RefreshStates]
  /\ accessState \in [1..MaxGen -> AccessStates]
  /\ tokenKind \in [1..MaxGen -> TokenKinds]
  /\ grantedScope \in [1..MaxGen -> ScopeLevels]
  /\ mcpAccepted \subseteq (1..MaxGen)

SingleUseCodeAndReplayKillsFamily ==
  /\ (codeState = "burned" => gen = 0)
  /\ (gen > 0 => codeState = "exchanged")
  /\ (familyRevoked => (\A g \in 1..MaxGen : refreshState[g] \in {"none", "revoked"}))

NoLiveTokensAfterAdminOrReplayRevoke ==
  familyRevoked =>
    (\A g \in 1..MaxGen : accessState[g] # "live" /\ accessState[g] # "shortened")

AtMostOneLiveRefresh ==
  Cardinality({g \in 1..MaxGen : refreshState[g] = "live"}) <= 1

MonotonicScopeDownscope ==
  /\ grantedScope[1] <= 2
  /\ (\A g \in 2..MaxGen :
        grantedScope[g] > 0 => grantedScope[g] <= grantedScope[g - 1])

CrossClientCannotRevoke ==
  revokedBy \notin (Clients \ {OwnerClient})

NoMcpAuthBypass ==
  \A g \in mcpAccepted :
    connActive /\ ~familyRevoked /\ accessState[g] \in {"live", "shortened"}

NoPatRotationFromMcp ==
  \A g \in 1..MaxGen : tokenKind[g] # "pat"

FamilyRevocationIsPermanent == [][familyRevoked => familyRevoked']_vars

CodeNeverUnburns == [][codeState # "unused" => codeState' # "unused"]_vars

EventualSessionTermination ==
  <>(familyRevoked \/ ~connActive \/ codeState = "burned")

=============================================================================
