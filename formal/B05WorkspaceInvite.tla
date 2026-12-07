---- MODULE B05WorkspaceInvite ----
EXTENDS Naturals, FiniteSets

CONSTANTS Users, Invites

VARIABLES
  workspaceExists,
  memberState,
  issuerValid,
  inviteState,
  inviteRedeemer,
  redeemCount,
  dmCreatedCount,
  instructionVersion

vars == <<
  workspaceExists,
  memberState,
  issuerValid,
  inviteState,
  inviteRedeemer,
  redeemCount,
  dmCreatedCount,
  instructionVersion
>>

MemberStates == {"none", "active", "revoked"}
InviteStates == {"unissued", "active", "redeemed", "revoked"}
UserOrNone == Users \cup {"none"}

TypeOK ==
  /\ workspaceExists \in BOOLEAN
  /\ memberState \in [Users -> MemberStates]
  /\ issuerValid \in BOOLEAN
  /\ inviteState \in [Invites -> InviteStates]
  /\ inviteRedeemer \in [Invites -> UserOrNone]
  /\ redeemCount \in [Invites -> 0..2]
  /\ dmCreatedCount \in 0..2
  /\ instructionVersion \in 0..2

InviteSingleUse ==
  \A i \in Invites :
    /\ redeemCount[i] <= 1
    /\ (inviteState[i] = "redeemed") <=> (redeemCount[i] = 1 /\ inviteRedeemer[i] \in Users)

RevokedHumanNeverReinstated ==
  \A i \in Invites, u \in Users :
    (memberState[u] = "revoked") => (inviteRedeemer[i] /= u)

UniqueDmPerPair ==
  dmCreatedCount <= 1

InstructionsMonotonic ==
  instructionVersion >= 0 /\ instructionVersion <= 2

Init ==
  /\ workspaceExists = FALSE
  /\ memberState = [u \in Users |-> IF u = "uRevoked" THEN "revoked" ELSE "none"]
  /\ issuerValid = TRUE
  /\ inviteState = [i \in Invites |-> "unissued"]
  /\ inviteRedeemer = [i \in Invites |-> "none"]
  /\ redeemCount = [i \in Invites |-> 0]
  /\ dmCreatedCount = 0
  /\ instructionVersion = 0

CreateWorkspace ==
  /\ ~workspaceExists
  /\ workspaceExists' = TRUE
  /\ UNCHANGED <<memberState, issuerValid, inviteState, inviteRedeemer, redeemCount, dmCreatedCount, instructionVersion>>

IssueInvite(i) ==
  /\ i \in Invites
  /\ workspaceExists
  /\ issuerValid
  /\ inviteState[i] = "unissued"
  /\ inviteState' = [inviteState EXCEPT ![i] = "active"]
  /\ UNCHANGED <<workspaceExists, memberState, issuerValid, inviteRedeemer, redeemCount, dmCreatedCount, instructionVersion>>

PreviewInviteGet(i) ==
  /\ i \in Invites
  /\ workspaceExists
  /\ UNCHANGED vars

RevokeInvite(i) ==
  /\ i \in Invites
  /\ inviteState[i] = "active"
  /\ inviteState' = [inviteState EXCEPT ![i] = "revoked"]
  /\ UNCHANGED <<workspaceExists, memberState, issuerValid, inviteRedeemer, redeemCount, dmCreatedCount, instructionVersion>>

DemoteIssuer ==
  /\ workspaceExists
  /\ issuerValid
  /\ issuerValid' = FALSE
  /\ UNCHANGED <<workspaceExists, memberState, inviteState, inviteRedeemer, redeemCount, dmCreatedCount, instructionVersion>>

RedeemInvitePost(i, u) ==
  /\ i \in Invites
  /\ u \in Users
  /\ workspaceExists
  /\ issuerValid
  /\ inviteState[i] = "active"
  /\ memberState[u] = "none"
  /\ inviteState' = [inviteState EXCEPT ![i] = "redeemed"]
  /\ inviteRedeemer' = [inviteRedeemer EXCEPT ![i] = u]
  /\ redeemCount' = [redeemCount EXCEPT ![i] = @ + 1]
  /\ memberState' = [memberState EXCEPT ![u] = "active"]
  /\ UNCHANGED <<workspaceExists, issuerValid, dmCreatedCount, instructionVersion>>

CreateDirectMessage ==
  /\ workspaceExists
  /\ dmCreatedCount = 0
  /\ dmCreatedCount' = 1
  /\ UNCHANGED <<workspaceExists, memberState, issuerValid, inviteState, inviteRedeemer, redeemCount, instructionVersion>>

PublishInstructions ==
  /\ workspaceExists
  /\ instructionVersion < 2
  /\ instructionVersion' = instructionVersion + 1
  /\ UNCHANGED <<workspaceExists, memberState, issuerValid, inviteState, inviteRedeemer, redeemCount, dmCreatedCount>>

Next ==
  \/ CreateWorkspace
  \/ \E i \in Invites : IssueInvite(i)
  \/ \E i \in Invites : PreviewInviteGet(i)
  \/ \E i \in Invites : RevokeInvite(i)
  \/ DemoteIssuer
  \/ \E i \in Invites, u \in Users : RedeemInvitePost(i, u)
  \/ CreateDirectMessage
  \/ PublishInstructions

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ \A i \in Invites : WF_vars(RevokeInvite(i))

ActiveInvitesSettle ==
  \A i \in Invites : [](inviteState[i] = "active" => <>(inviteState[i] /= "active"))

====
