---- MODULE B02MemberAgentOnboarding ----

VARIABLES
  agentOwner,
  ownerLocked,
  txPhase,
  committedOwner,
  dnsTargetKind,
  dnsTargetOwner,
  chanArchived,
  targetBanned,
  chanLocked,
  enrollPhase,
  enrollCaller,
  enrollChanKind,
  committedArchived,
  committedBanned,
  oauthCodeUri,
  oauthTokenUri,
  promptCaller,
  oversightSender,
  oversightProvider,
  oversightUrlExposed

vars == <<
  agentOwner,
  ownerLocked,
  txPhase,
  committedOwner,
  dnsTargetKind,
  dnsTargetOwner,
  chanArchived,
  targetBanned,
  chanLocked,
  enrollPhase,
  enrollCaller,
  enrollChanKind,
  committedArchived,
  committedBanned,
  oauthCodeUri,
  oauthTokenUri,
  promptCaller,
  oversightSender,
  oversightProvider,
  oversightUrlExposed
>>

Owners == {"member", "owner"}
TxPhases == {"idle", "pre_dns_ok", "locked", "committed"}
EnrollPhases == {"idle", "pending", "committed"}
OAuthCodeUris == {"none", "cursor_exact", "cursor_smuggled", "localhost_9000", "loopback_127_9000"}
OAuthTokenUris == {"none", "cursor_exact", "localhost_9000", "localhost_9001"}

TypeOK ==
  /\ agentOwner \in Owners
  /\ ownerLocked \in BOOLEAN
  /\ txPhase \in TxPhases
  /\ committedOwner \in {"none", "member", "owner"}
  /\ dnsTargetKind \in {"none", "agent", "service"}
  /\ dnsTargetOwner \in {"none", "member", "owner"}
  /\ chanArchived \in BOOLEAN
  /\ targetBanned \in BOOLEAN
  /\ chanLocked \in BOOLEAN
  /\ enrollPhase \in EnrollPhases
  /\ enrollCaller \in {"none", "member", "owner"}
  /\ enrollChanKind \in {"none", "public", "private_other"}
  /\ committedArchived \in BOOLEAN
  /\ committedBanned \in BOOLEAN
  /\ oauthCodeUri \in OAuthCodeUris
  /\ oauthTokenUri \in OAuthTokenUris
  /\ promptCaller \in {"none", "human", "agent", "external_contact"}
  /\ oversightSender \in {"none", "human", "agent", "external_contact"}
  /\ oversightProvider \in {"none", "active_provider"}
  /\ oversightUrlExposed \in BOOLEAN

MemberTransportAndDnsBounds ==
  /\ (txPhase = "locked") => (ownerLocked /\ agentOwner = "member")
  /\ (txPhase = "committed") => (committedOwner = "member")
  /\ (dnsTargetKind # "none") => (dnsTargetKind = "agent" /\ dnsTargetOwner = "member")

ChannelEnrollmentAndTxBounds ==
  /\ (enrollPhase = "committed") => ~committedArchived
  /\ (enrollPhase = "committed") => ~(committedBanned /\ enrollCaller = "member")
  /\ (enrollPhase = "committed") => (enrollChanKind # "private_other")

OAuthPromptsAndPrivacyBounds ==
  /\ oauthCodeUri \in {"none", "cursor_exact", "localhost_9000"}
  /\ oauthTokenUri \in {"none", "cursor_exact", "localhost_9000"}
  /\ promptCaller # "external_contact"
  /\ ~oversightUrlExposed
  /\ (oversightSender \in {"human", "external_contact"}) => (oversightProvider = "none")

Safety ==
  /\ MemberTransportAndDnsBounds
  /\ ChannelEnrollmentAndTxBounds
  /\ OAuthPromptsAndPrivacyBounds

Init ==
  /\ agentOwner = "member"
  /\ ownerLocked = FALSE
  /\ txPhase = "idle"
  /\ committedOwner = "none"
  /\ dnsTargetKind = "none"
  /\ dnsTargetOwner = "none"
  /\ chanArchived = FALSE
  /\ targetBanned = FALSE
  /\ chanLocked = FALSE
  /\ enrollPhase = "idle"
  /\ enrollCaller = "none"
  /\ enrollChanKind = "none"
  /\ committedArchived = FALSE
  /\ committedBanned = FALSE
  /\ oauthCodeUri = "none"
  /\ oauthTokenUri = "none"
  /\ promptCaller = "none"
  /\ oversightSender = "none"
  /\ oversightProvider = "none"
  /\ oversightUrlExposed = FALSE

TransferAgentOwner ==
  /\ ~ownerLocked
  /\ agentOwner' = IF agentOwner = "member" THEN "owner" ELSE "member"
  /\ UNCHANGED <<
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

PreDnsCheck ==
  /\ txPhase = "idle"
  /\ \E kind \in {"agent", "service"} :
       IF kind = "agent" /\ agentOwner = "member"
         THEN /\ txPhase' = "pre_dns_ok"
              /\ dnsTargetKind' = kind
              /\ dnsTargetOwner' = agentOwner
         ELSE /\ txPhase' = "idle"
              /\ dnsTargetKind' = "none"
              /\ dnsTargetOwner' = "none"
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       committedOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

AcquireOwnerLock ==
  /\ txPhase = "pre_dns_ok"
  /\ IF agentOwner = "member"
       THEN /\ ownerLocked' = TRUE
            /\ txPhase' = "locked"
       ELSE /\ ownerLocked' = FALSE
            /\ txPhase' = "idle"
  /\ UNCHANGED <<
       agentOwner,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

CommitMemberWrite ==
  /\ txPhase = "locked"
  /\ txPhase' = "committed"
  /\ committedOwner' = agentOwner
  /\ ownerLocked' = FALSE
  /\ UNCHANGED <<
       agentOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ResetMemberTx ==
  /\ txPhase = "committed"
  /\ txPhase' = "idle"
  /\ committedOwner' = "none"
  /\ dnsTargetKind' = "none"
  /\ dnsTargetOwner' = "none"
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ArchiveChannel ==
  /\ ~chanLocked
  /\ chanArchived' = ~chanArchived
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ToggleBan ==
  /\ ~chanLocked
  /\ targetBanned' = ~targetBanned
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

BeginCreateAndEnroll ==
  /\ enrollPhase = "idle"
  /\ \E caller \in {"member", "owner"}, kind \in {"public", "private_other"} :
       LET privateAllowed == kind # "private_other"
           banAllowed == ~(targetBanned /\ caller = "member")
           archiveAllowed == ~chanArchived
       IN
         IF privateAllowed /\ banAllowed /\ archiveAllowed
           THEN /\ enrollPhase' = "pending"
                /\ chanLocked' = TRUE
                /\ enrollCaller' = caller
                /\ enrollChanKind' = kind
           ELSE UNCHANGED <<enrollPhase, chanLocked, enrollCaller, enrollChanKind>>
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       committedArchived,
       committedBanned,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

CommitCreateAndEnroll ==
  /\ enrollPhase = "pending"
  /\ enrollPhase' = "committed"
  /\ chanLocked' = FALSE
  /\ committedArchived' = chanArchived
  /\ committedBanned' = targetBanned
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       enrollCaller,
       enrollChanKind,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ResetCreateAndEnroll ==
  /\ enrollPhase = "committed"
  /\ enrollPhase' = "idle"
  /\ enrollCaller' = "none"
  /\ enrollChanKind' = "none"
  /\ committedArchived' = FALSE
  /\ committedBanned' = FALSE
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       oauthCodeUri,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

AuthorizeOAuthCode ==
  /\ oauthCodeUri = "none"
  /\ \E reqUri \in {"cursor_exact", "cursor_smuggled", "localhost_9000", "loopback_127_9000"} :
       IF reqUri \in {"cursor_exact", "localhost_9000"}
         THEN oauthCodeUri' = reqUri
         ELSE UNCHANGED oauthCodeUri
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       oauthTokenUri,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ExchangeOAuthToken ==
  /\ oauthCodeUri # "none"
  /\ \E tokenUri \in {"cursor_exact", "localhost_9000", "localhost_9001"} :
       IF tokenUri = oauthCodeUri
         THEN /\ oauthTokenUri' = tokenUri
              /\ oauthCodeUri' = "none"
         ELSE /\ oauthCodeUri' = "none"
              /\ UNCHANGED oauthTokenUri
  /\ UNCHANGED <<
       agentOwner,
       ownerLocked,
       txPhase,
       committedOwner,
       dnsTargetKind,
       dnsTargetOwner,
       chanArchived,
       targetBanned,
       chanLocked,
       enrollPhase,
       enrollCaller,
       enrollChanKind,
       committedArchived,
       committedBanned,
       promptCaller,
       oversightSender,
       oversightProvider,
       oversightUrlExposed
     >>

ServeMcpPrompt ==
  \E caller \in {"human", "agent", "external_contact"} :
    /\ IF caller # "external_contact"
         THEN promptCaller' = caller
         ELSE UNCHANGED promptCaller
    /\ UNCHANGED <<
         agentOwner,
         ownerLocked,
         txPhase,
         committedOwner,
         dnsTargetKind,
         dnsTargetOwner,
         chanArchived,
         targetBanned,
         chanLocked,
         enrollPhase,
         enrollCaller,
         enrollChanKind,
         committedArchived,
         committedBanned,
         oauthCodeUri,
         oauthTokenUri,
         oversightSender,
         oversightProvider,
         oversightUrlExposed
       >>

ProjectOversightMessage ==
  \E sender \in {"human", "agent", "external_contact"}, hasActiveConn \in BOOLEAN :
    /\ oversightSender' = sender
    /\ oversightProvider' = IF sender = "agent" /\ hasActiveConn THEN "active_provider" ELSE "none"
    /\ oversightUrlExposed' = FALSE
    /\ UNCHANGED <<
         agentOwner,
         ownerLocked,
         txPhase,
         committedOwner,
         dnsTargetKind,
         dnsTargetOwner,
         chanArchived,
         targetBanned,
         chanLocked,
         enrollPhase,
         enrollCaller,
         enrollChanKind,
         committedArchived,
         committedBanned,
         oauthCodeUri,
         oauthTokenUri,
         promptCaller
       >>

Next ==
  \/ TransferAgentOwner
  \/ PreDnsCheck
  \/ AcquireOwnerLock
  \/ CommitMemberWrite
  \/ ResetMemberTx
  \/ ArchiveChannel
  \/ ToggleBan
  \/ BeginCreateAndEnroll
  \/ CommitCreateAndEnroll
  \/ ResetCreateAndEnroll
  \/ AuthorizeOAuthCode
  \/ ExchangeOAuthToken
  \/ ServeMcpPrompt
  \/ ProjectOversightMessage

Spec ==
  /\ Init
  /\ [][Next]_vars

====
