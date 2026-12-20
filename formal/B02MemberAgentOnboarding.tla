---- MODULE B02MemberAgentOnboarding ----

VARIABLES
  agentOwner,
  generalArchived,
  banStatus,
  lastMemberGrant,
  lastDnsProbe,
  lastTxState,
  lastOAuthState,
  lastPromptState,
  lastOversightState

vars == <<
  agentOwner,
  generalArchived,
  banStatus,
  lastMemberGrant,
  lastDnsProbe,
  lastTxState,
  lastOAuthState,
  lastPromptState,
  lastOversightState
>>

Owners == {"member", "owner"}
BanStatuses == {"none", "admin_removed"}
MemberGrants == {"none", "valid_grant", "invalid_grant"}
DnsProbes == {"none", "authorized", "unauthorized"}
TxStates == {"idle", "committed_enrolled", "rolled_back", "orphan_partial", "ban_bypassed"}
OAuthStates == {"idle", "accepted_exact_cursor", "accepted_same_host_loopback", "rejected", "accepted_smuggled"}
PromptStates == {"idle", "internal_ok", "external_denied", "external_leaked"}
OversightStates == {"idle", "provider_only", "url_leaked"}

TypeOK ==
  /\ agentOwner \in Owners
  /\ generalArchived \in BOOLEAN
  /\ banStatus \in BanStatuses
  /\ lastMemberGrant \in MemberGrants
  /\ lastDnsProbe \in DnsProbes
  /\ lastTxState \in TxStates
  /\ lastOAuthState \in OAuthStates
  /\ lastPromptState \in PromptStates
  /\ lastOversightState \in OversightStates

MemberTransportAndDnsBounds ==
  /\ lastMemberGrant # "invalid_grant"
  /\ lastDnsProbe # "unauthorized"

ChannelEnrollmentAndTxBounds ==
  /\ lastTxState # "orphan_partial"
  /\ lastTxState # "ban_bypassed"

OAuthPromptsAndPrivacyBounds ==
  /\ lastOAuthState # "accepted_smuggled"
  /\ lastPromptState # "external_leaked"
  /\ lastOversightState # "url_leaked"

Safety ==
  /\ MemberTransportAndDnsBounds
  /\ ChannelEnrollmentAndTxBounds
  /\ OAuthPromptsAndPrivacyBounds

Init ==
  /\ agentOwner = "member"
  /\ generalArchived = FALSE
  /\ banStatus = "none"
  /\ lastMemberGrant = "none"
  /\ lastDnsProbe = "none"
  /\ lastTxState = "idle"
  /\ lastOAuthState = "idle"
  /\ lastPromptState = "idle"
  /\ lastOversightState = "idle"

TransferAgentOwner ==
  \E nextOwner \in Owners :
    /\ agentOwner' = nextOwner
    /\ UNCHANGED <<
         generalArchived,
         banStatus,
         lastMemberGrant,
         lastDnsProbe,
         lastTxState,
         lastOAuthState,
         lastPromptState,
         lastOversightState
       >>

ToggleChannelState ==
  \E nextArchived \in BOOLEAN, nextBan \in BanStatuses :
    /\ generalArchived' = nextArchived
    /\ banStatus' = nextBan
    /\ UNCHANGED <<
         agentOwner,
         lastMemberGrant,
         lastDnsProbe,
         lastTxState,
         lastOAuthState,
         lastPromptState,
         lastOversightState
       >>

ApplyMemberTransportOp ==
  \E role \in {"admin", "member", "contact"},
     auth \in {"jwt", "pat"},
     kind \in {"agent", "service"},
     isForeignPat \in BOOLEAN :
    LET policyAuthorized ==
          /\ auth = "jwt"
          /\ ~isForeignPat
          /\ (role = "admin" \/ (role = "member" /\ kind = "agent" /\ agentOwner = "member"))
        ownerLockGuard == (role = "admin") \/ (role = "member" /\ kind = "agent" /\ agentOwner = "member")
        dualGateGuard == ~isForeignPat
        opGranted == (auth = "jwt") /\ ownerLockGuard /\ dualGateGuard
    IN
      /\ lastMemberGrant' =
           IF ~opGranted THEN "none"
           ELSE IF policyAuthorized THEN "valid_grant"
           ELSE "invalid_grant"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastDnsProbe,
           lastTxState,
           lastOAuthState,
           lastPromptState,
           lastOversightState
         >>

ApplyPreDnsMutation ==
  \E role \in {"admin", "member"},
     kind \in {"agent", "service"} :
    LET dnsAuthorized == (role = "admin") \/ (role = "member" /\ kind = "agent" /\ agentOwner = "member")
        preDnsGuard == dnsAuthorized
    IN
      /\ lastDnsProbe' =
           IF ~preDnsGuard THEN "none"
           ELSE IF dnsAuthorized THEN "authorized"
           ELSE "unauthorized"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastMemberGrant,
           lastTxState,
           lastOAuthState,
           lastPromptState,
           lastOversightState
         >>

CreateAndEnrollTx ==
  \E role \in {"admin", "member"} :
    LET archiveBlocked == generalArchived
        banBlocked == (banStatus = "admin_removed") /\ (role = "member")
        rollbackOnArchive == archiveBlocked
        enforceBan == banBlocked
    IN
      /\ lastTxState' =
           IF archiveBlocked THEN
             IF rollbackOnArchive THEN "rolled_back" ELSE "orphan_partial"
           ELSE IF banBlocked THEN
             IF enforceBan THEN "rolled_back" ELSE "ban_bypassed"
           ELSE "committed_enrolled"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastMemberGrant,
           lastDnsProbe,
           lastOAuthState,
           lastPromptState,
           lastOversightState
         >>

ValidateOAuthCallback ==
  \E cb \in {"cursor_exact", "cursor_smuggled", "loopback_same_host", "loopback_cross_host"} :
    LET callbackSafe == cb \in {"cursor_exact", "loopback_same_host"}
        exactCursorAndHostGuard == cb \in {"cursor_exact", "loopback_same_host"}
    IN
      /\ lastOAuthState' =
           IF ~exactCursorAndHostGuard THEN "rejected"
           ELSE IF callbackSafe THEN
             IF cb = "cursor_exact" THEN "accepted_exact_cursor" ELSE "accepted_same_host_loopback"
           ELSE "accepted_smuggled"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastMemberGrant,
           lastDnsProbe,
           lastTxState,
           lastPromptState,
           lastOversightState
         >>

ResolveMcpPromptAccess ==
  \E caller \in {"human", "agent", "external_contact"} :
    LET internalOnlyGuard == caller # "external_contact"
    IN
      /\ lastPromptState' =
           IF ~internalOnlyGuard THEN "external_denied"
           ELSE IF caller # "external_contact" THEN "internal_ok"
           ELSE "external_leaked"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastMemberGrant,
           lastDnsProbe,
           lastTxState,
           lastOAuthState,
           lastOversightState
         >>

ProjectOversightMessage ==
  \E sender \in {"human", "agent", "external_contact"} :
    LET redactDestinationUrl == TRUE
    IN
      /\ lastOversightState' =
           IF redactDestinationUrl THEN "provider_only" ELSE "url_leaked"
      /\ UNCHANGED <<
           agentOwner,
           generalArchived,
           banStatus,
           lastMemberGrant,
           lastDnsProbe,
           lastTxState,
           lastOAuthState,
           lastPromptState
         >>

Next ==
  \/ TransferAgentOwner
  \/ ToggleChannelState
  \/ ApplyMemberTransportOp
  \/ ApplyPreDnsMutation
  \/ CreateAndEnrollTx
  \/ ValidateOAuthCallback
  \/ ResolveMcpPromptAccess
  \/ ProjectOversightMessage

Spec ==
  /\ Init
  /\ [][Next]_vars

====
