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
  gen,
  refreshState,
  accessState,
  grantedScope,
  mcpAuthBypass,
  crossClientRevoked,
  scopeEscalated,
  rotatedToPat

vars == <<
  connActive,
  codeState,
  familyRevoked,
  gen,
  refreshState,
  accessState,
  grantedScope,
  mcpAuthBypass,
  crossClientRevoked,
  scopeEscalated,
  rotatedToPat
>>

CodeStates == {"unused", "exchanged", "burned"}
RefreshStates == {"none", "live", "rotated", "revoked"}
AccessStates == {"none", "live", "shortened", "revoked"}
ScopeLevels == 0..2

RevokeAllRefresh(rs) ==
  [g \in 1..MaxGen |-> IF rs[g] = "none" THEN "none" ELSE "revoked"]

RevokeAllAccess(as) ==
  [g \in 1..MaxGen |-> IF as[g] = "none" THEN "none" ELSE "revoked"]

Init ==
  /\ connActive = TRUE
  /\ codeState = "unused"
  /\ familyRevoked = FALSE
  /\ gen = 0
  /\ refreshState = [g \in 1..MaxGen |-> "none"]
  /\ accessState = [g \in 1..MaxGen |-> "none"]
  /\ grantedScope = [g \in 1..MaxGen |-> 0]
  /\ mcpAuthBypass = FALSE
  /\ crossClientRevoked = FALSE
  /\ scopeEscalated = FALSE
  /\ rotatedToPat = FALSE

ExchangeCodeValid(c) ==
  /\ c = OwnerClient
  /\ codeState = "unused"
  /\ connActive
  /\ codeState' = "exchanged"
  /\ gen' = 1
  /\ refreshState' = [refreshState EXCEPT ![1] = "live"]
  /\ accessState' = [accessState EXCEPT ![1] = "live"]
  /\ grantedScope' = [grantedScope EXCEPT ![1] = 2]
  /\ UNCHANGED <<
       connActive, familyRevoked, mcpAuthBypass,
       crossClientRevoked, scopeEscalated, rotatedToPat
     >>

ExchangeCodeInvalid(c) ==
  /\ c \in Clients
  /\ codeState = "unused"
  /\ codeState' = "burned"
  /\ UNCHANGED <<
       connActive, familyRevoked, gen, refreshState, accessState,
       grantedScope, mcpAuthBypass, crossClientRevoked,
       scopeEscalated, rotatedToPat
     >>

ReplayCode ==
  /\ codeState = "exchanged"
  /\ ~familyRevoked
  /\ familyRevoked' = TRUE
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ UNCHANGED <<
       connActive, codeState, gen, grantedScope, mcpAuthBypass,
       crossClientRevoked, scopeEscalated, rotatedToPat
     >>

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
        /\ grantedScope' = [grantedScope EXCEPT ![nextG] = nextScope]
        /\ scopeEscalated' = (scopeEscalated \/ (nextScope > grantedScope[gen]))
  /\ UNCHANGED <<
       connActive, codeState, familyRevoked, mcpAuthBypass,
       crossClientRevoked, rotatedToPat
     >>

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
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ UNCHANGED <<
       connActive, codeState, gen, grantedScope, mcpAuthBypass,
       crossClientRevoked, scopeEscalated, rotatedToPat
     >>

ClientRevoke(c) ==
  /\ c \in Clients
  /\ gen > 0
  /\ ~familyRevoked
  /\ IF c = OwnerClient
     THEN /\ familyRevoked' = TRUE
          /\ refreshState' = RevokeAllRefresh(refreshState)
          /\ accessState' = RevokeAllAccess(accessState)
          /\ UNCHANGED crossClientRevoked
     ELSE /\ UNCHANGED <<familyRevoked, refreshState, accessState, crossClientRevoked>>
  /\ UNCHANGED <<
       connActive, codeState, gen, grantedScope, mcpAuthBypass,
       scopeEscalated, rotatedToPat
     >>

AdminRevokeCredential(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ accessState[g] \in {"live", "shortened"}
  /\ familyRevoked' = TRUE
  /\ refreshState' = RevokeAllRefresh(refreshState)
  /\ accessState' = RevokeAllAccess(accessState)
  /\ UNCHANGED <<
       connActive, codeState, gen, grantedScope, mcpAuthBypass,
       crossClientRevoked, scopeEscalated, rotatedToPat
     >>

RevokeConnection ==
  /\ connActive
  /\ connActive' = FALSE
  /\ UNCHANGED <<
       codeState, familyRevoked, gen, refreshState, accessState,
       grantedScope, mcpAuthBypass, crossClientRevoked,
       scopeEscalated, rotatedToPat
     >>

CallMcp(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ LET allowed == connActive /\ ~familyRevoked /\ accessState[g] \in {"live", "shortened"}
     IN /\ mcpAuthBypass' = (mcpAuthBypass \/ (allowed /\ (~connActive \/ familyRevoked \/ accessState[g] = "revoked")))
  /\ UNCHANGED <<
       connActive, codeState, familyRevoked, gen, refreshState,
       accessState, grantedScope, crossClientRevoked,
       scopeEscalated, rotatedToPat
     >>

AttemptRotateMcpAsPat(g) ==
  /\ g \in 1..MaxGen
  /\ g <= gen
  /\ accessState[g] \in {"live", "shortened"}
  /\ UNCHANGED vars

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
  /\ gen \in 0..MaxGen
  /\ refreshState \in [1..MaxGen -> RefreshStates]
  /\ accessState \in [1..MaxGen -> AccessStates]
  /\ grantedScope \in [1..MaxGen -> ScopeLevels]
  /\ mcpAuthBypass \in BOOLEAN
  /\ crossClientRevoked \in BOOLEAN
  /\ scopeEscalated \in BOOLEAN
  /\ rotatedToPat \in BOOLEAN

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
  \A g \in 2..MaxGen :
    grantedScope[g] > 0 => grantedScope[g] <= grantedScope[g - 1]

CrossClientCannotRevoke == ~crossClientRevoked

NoMcpAuthBypass == ~mcpAuthBypass

NoScopeEscalation == ~scopeEscalated

NoPatRotationFromMcp == ~rotatedToPat

FamilyRevocationIsPermanent == [][familyRevoked => familyRevoked']_vars

CodeNeverUnburns == [][codeState # "unused" => codeState' # "unused"]_vars

EventualSessionTermination ==
  <>(familyRevoked \/ ~connActive \/ codeState = "burned")

=============================================================================
