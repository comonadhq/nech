---- MODULE ShareableWebMcp ----
EXTENDS Naturals

VARIABLES
  clock,
  hardDeadline,
  hasRotated,
  lastRotateClock,
  rotatedExpiry,
  webViewTtl,
  webViewInviteTtl,
  guestTarget,
  guestReadAllowed,
  guestWriteAllowed,
  agentOwner,
  ownerManagesChannel,
  authorizedBy,
  lastManageOwner,
  lastManageOwnerActive,
  agentRequireApproval,
  agentHistoryMode,
  agentAccessMode,
  lastRevokeAuthorized,
  lastBlockByAdmin,
  txPhase,
  topicPosted,
  inviteInserted,
  noticePosted

vars == <<
  clock,
  hardDeadline,
  hasRotated,
  lastRotateClock,
  rotatedExpiry,
  webViewTtl,
  webViewInviteTtl,
  guestTarget,
  guestReadAllowed,
  guestWriteAllowed,
  agentOwner,
  ownerManagesChannel,
  authorizedBy,
  lastManageOwner,
  lastManageOwnerActive,
  agentRequireApproval,
  agentHistoryMode,
  agentAccessMode,
  lastRevokeAuthorized,
  lastBlockByAdmin,
  txPhase,
  topicPosted,
  inviteInserted,
  noticePosted
>>

Owners == {"owner_a", "owner_b"}
Targets == {"none", "pinned_root", "other_root", "future_root"}
AgentHistoryModes == {"none", "thread_only", "authorised"}
AccessModes == {"web_view", "api"}
TxPhases == {"idle", "prepared", "topic_written", "invite_written", "committed"}

TypeOK ==
  /\ clock \in 0..3
  /\ hardDeadline \in 1..2
  /\ hasRotated \in BOOLEAN
  /\ lastRotateClock \in 0..3
  /\ rotatedExpiry \in 0..3
  /\ webViewTtl \in 0..3
  /\ webViewInviteTtl \in 0..3
  /\ guestTarget \in Targets
  /\ guestReadAllowed \in BOOLEAN
  /\ guestWriteAllowed \in BOOLEAN
  /\ agentOwner \in Owners
  /\ ownerManagesChannel \in BOOLEAN
  /\ authorizedBy \in {"none", "owner_a", "owner_b"}
  /\ lastManageOwner \in {"none", "owner_a", "owner_b"}
  /\ lastManageOwnerActive \in BOOLEAN
  /\ agentRequireApproval \in BOOLEAN
  /\ agentHistoryMode \in AgentHistoryModes
  /\ agentAccessMode \in AccessModes
  /\ lastRevokeAuthorized \in BOOLEAN
  /\ lastBlockByAdmin \in BOOLEAN
  /\ txPhase \in TxPhases
  /\ topicPosted \in BOOLEAN
  /\ inviteInserted \in BOOLEAN
  /\ noticePosted \in BOOLEAN

WebViewTtlAndThreadOnlyBounds ==
  /\ webViewTtl \in 1..2
  /\ webViewInviteTtl = webViewTtl
  /\ rotatedExpiry <= hardDeadline
  /\ hasRotated => (lastRotateClock < hardDeadline)
  /\ guestReadAllowed => (guestTarget = "pinned_root")
  /\ guestWriteAllowed => (guestTarget = "pinned_root")

AgentAuthorityAndOwnershipBounds ==
  /\ agentAccessMode = "web_view"
  /\ agentRequireApproval
  /\ agentHistoryMode \in {"none", "thread_only"}
  /\ (lastManageOwner # "none") =>
       (lastManageOwner = authorizedBy /\ lastManageOwnerActive)

ChannelOwnerRevokeBounds ==
  /\ lastRevokeAuthorized
  /\ lastBlockByAdmin

AtomicTopicAndNoticeBounds ==
  /\ (txPhase = "idle") => (~topicPosted /\ ~inviteInserted /\ ~noticePosted)
  /\ (txPhase = "committed") => (topicPosted /\ inviteInserted /\ noticePosted)

ShareLinkSafety ==
  /\ WebViewTtlAndThreadOnlyBounds
  /\ AgentAuthorityAndOwnershipBounds
  /\ ChannelOwnerRevokeBounds
  /\ AtomicTopicAndNoticeBounds

Init ==
  /\ clock = 0
  /\ hardDeadline = 2
  /\ hasRotated = FALSE
  /\ lastRotateClock = 0
  /\ rotatedExpiry = 0
  /\ webViewTtl = 1
  /\ webViewInviteTtl = 1
  /\ guestTarget = "none"
  /\ guestReadAllowed = FALSE
  /\ guestWriteAllowed = FALSE
  /\ agentOwner = "owner_a"
  /\ ownerManagesChannel = TRUE
  /\ authorizedBy = "none"
  /\ lastManageOwner = "none"
  /\ lastManageOwnerActive = TRUE
  /\ agentRequireApproval = TRUE
  /\ agentHistoryMode = "thread_only"
  /\ agentAccessMode = "web_view"
  /\ lastRevokeAuthorized = TRUE
  /\ lastBlockByAdmin = TRUE
  /\ txPhase = "idle"
  /\ topicPosted = FALSE
  /\ inviteInserted = FALSE
  /\ noticePosted = FALSE

EvaluateShareLink ==
  /\ \E ttl \in 0..3, invTtl \in 0..3, mode \in AccessModes, reqApp \in BOOLEAN, hist \in AgentHistoryModes :
       LET admitted ==
             /\ ttl \in 1..2
             /\ invTtl = ttl
             /\ mode = "web_view"
             /\ reqApp
             /\ hist \in {"none", "thread_only"}
       IN IF admitted
            THEN /\ webViewTtl' = ttl
                 /\ webViewInviteTtl' = invTtl
                 /\ agentAccessMode' = mode
                 /\ agentRequireApproval' = reqApp
                 /\ agentHistoryMode' = hist
            ELSE UNCHANGED <<webViewTtl, webViewInviteTtl, agentAccessMode, agentRequireApproval, agentHistoryMode>>
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

AdvanceClock ==
  /\ clock < 3
  /\ clock' = clock + 1
  /\ UNCHANGED <<
       hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

RotateCredential ==
  /\ clock < hardDeadline
  /\ \E reqEnd \in 1..3 :
       LET clamped == IF reqEnd <= hardDeadline THEN reqEnd ELSE hardDeadline
       IN /\ rotatedExpiry' = clamped
          /\ hasRotated' = TRUE
          /\ lastRotateClock' = clock
  /\ UNCHANGED <<
       clock, hardDeadline, webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

CheckThreadOnlyAccess ==
  /\ \E tgt \in {"pinned_root", "other_root", "future_root"}, writeOp \in BOOLEAN :
       LET visible == (tgt = "pinned_root")
       IN /\ guestTarget' = tgt
          /\ guestReadAllowed' = (~writeOp /\ visible)
          /\ guestWriteAllowed' = (writeOp /\ visible)
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

ChangeAgentOwnership ==
  /\ \E nextOwner \in Owners, manages \in BOOLEAN :
       /\ agentOwner' = nextOwner
       /\ ownerManagesChannel' = manages
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

AgentManageShareLink ==
  /\ authorizedBy # "none"
  /\ agentOwner = authorizedBy
  /\ ownerManagesChannel
  /\ lastManageOwner' = agentOwner
  /\ lastManageOwnerActive' = ownerManagesChannel
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

EvaluateContactRevoke ==
  /\ \E isAdmin \in BOOLEAN, ownsChan \in BOOLEAN, act \in {"revoke", "block", "unblock"} :
       IF act = "revoke"
         THEN /\ (isAdmin \/ ownsChan)
              /\ lastRevokeAuthorized' = (isAdmin \/ ownsChan)
              /\ UNCHANGED lastBlockByAdmin
         ELSE /\ isAdmin
              /\ lastBlockByAdmin' = isAdmin
              /\ UNCHANGED lastRevokeAuthorized
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       txPhase, topicPosted, inviteInserted, noticePosted
     >>

BeginAtomicShareTx ==
  /\ txPhase = "idle"
  /\ ownerManagesChannel
  /\ txPhase' = "prepared"
  /\ authorizedBy' = agentOwner
  /\ lastManageOwner' = "none"
  /\ lastManageOwnerActive' = TRUE
  /\ topicPosted' = FALSE
  /\ inviteInserted' = FALSE
  /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin
     >>

WriteTopic ==
  /\ txPhase = "prepared"
  /\ txPhase' = "topic_written"
  /\ topicPosted' = TRUE
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin,
       inviteInserted, noticePosted
     >>

InsertInvitationOrRollback ==
  /\ txPhase = "topic_written"
  /\ \E inviteOk \in BOOLEAN :
       IF inviteOk
         THEN /\ txPhase' = "invite_written"
              /\ inviteInserted' = TRUE
              /\ UNCHANGED <<topicPosted, noticePosted>>
         ELSE /\ txPhase' = "idle"
              /\ topicPosted' = FALSE
              /\ inviteInserted' = FALSE
              /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin
     >>

WriteNoticeOrRollback ==
  /\ txPhase = "invite_written"
  /\ \E noticeOk \in BOOLEAN :
       IF noticeOk
         THEN /\ txPhase' = "committed"
              /\ noticePosted' = TRUE
              /\ UNCHANGED <<topicPosted, inviteInserted>>
         ELSE /\ txPhase' = "idle"
              /\ topicPosted' = FALSE
              /\ inviteInserted' = FALSE
              /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin
     >>

ResetAtomicShareTx ==
  /\ txPhase = "committed"
  /\ txPhase' = "idle"
  /\ topicPosted' = FALSE
  /\ inviteInserted' = FALSE
  /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, hasRotated, lastRotateClock, rotatedExpiry,
       webViewTtl, webViewInviteTtl,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, lastManageOwner, lastManageOwnerActive,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       lastRevokeAuthorized, lastBlockByAdmin
     >>

Next ==
  \/ EvaluateShareLink
  \/ AdvanceClock
  \/ RotateCredential
  \/ CheckThreadOnlyAccess
  \/ ChangeAgentOwnership
  \/ AgentManageShareLink
  \/ EvaluateContactRevoke
  \/ BeginAtomicShareTx
  \/ WriteTopic
  \/ InsertInvitationOrRollback
  \/ WriteNoticeOrRollback
  \/ ResetAtomicShareTx

Spec == Init /\ [][Next]_vars
====
