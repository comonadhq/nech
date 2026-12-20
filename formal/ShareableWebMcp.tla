---- MODULE ShareableWebMcp ----
EXTENDS Naturals

VARIABLES
  clock,
  hardDeadline,
  rotatedExpiry,
  rotatedPastDeadline,
  ttlBoundValid,
  guestTarget,
  guestReadAllowed,
  guestWriteAllowed,
  agentOwner,
  ownerManagesChannel,
  authorizedBy,
  agentRequireApproval,
  agentHistoryMode,
  agentAccessMode,
  agentStaleCommitted,
  contactChannelOwned,
  callerIsAdmin,
  revokeCommittedValid,
  nonAdminBlockCommitted,
  txPhase,
  topicPosted,
  inviteInserted,
  noticePosted,
  orphanedTopic,
  silentAgentInvite

vars == <<
  clock,
  hardDeadline,
  rotatedExpiry,
  rotatedPastDeadline,
  ttlBoundValid,
  guestTarget,
  guestReadAllowed,
  guestWriteAllowed,
  agentOwner,
  ownerManagesChannel,
  authorizedBy,
  agentRequireApproval,
  agentHistoryMode,
  agentAccessMode,
  agentStaleCommitted,
  contactChannelOwned,
  callerIsAdmin,
  revokeCommittedValid,
  nonAdminBlockCommitted,
  txPhase,
  topicPosted,
  inviteInserted,
  noticePosted,
  orphanedTopic,
  silentAgentInvite
>>

Owners == {"owner_a", "owner_b"}
Targets == {"none", "pinned_root", "other_root", "future_root"}
AgentHistoryModes == {"none", "thread_only", "authorised"}
AccessModes == {"web_view", "api"}
TxPhases == {"idle", "prepared", "topic_written", "invite_written", "committed"}

TypeOK ==
  /\ clock \in 0..3
  /\ hardDeadline \in 1..2
  /\ rotatedExpiry \in 0..3
  /\ rotatedPastDeadline \in BOOLEAN
  /\ ttlBoundValid \in BOOLEAN
  /\ guestTarget \in Targets
  /\ guestReadAllowed \in BOOLEAN
  /\ guestWriteAllowed \in BOOLEAN
  /\ agentOwner \in Owners
  /\ ownerManagesChannel \in BOOLEAN
  /\ authorizedBy \in {"none", "owner_a", "owner_b"}
  /\ agentRequireApproval \in BOOLEAN
  /\ agentHistoryMode \in AgentHistoryModes
  /\ agentAccessMode \in AccessModes
  /\ agentStaleCommitted \in BOOLEAN
  /\ contactChannelOwned \in BOOLEAN
  /\ callerIsAdmin \in BOOLEAN
  /\ revokeCommittedValid \in BOOLEAN
  /\ nonAdminBlockCommitted \in BOOLEAN
  /\ txPhase \in TxPhases
  /\ topicPosted \in BOOLEAN
  /\ inviteInserted \in BOOLEAN
  /\ noticePosted \in BOOLEAN
  /\ orphanedTopic \in BOOLEAN
  /\ silentAgentInvite \in BOOLEAN

WebViewTtlAndThreadOnlyBounds ==
  /\ ttlBoundValid
  /\ rotatedExpiry <= hardDeadline
  /\ ~rotatedPastDeadline
  /\ guestReadAllowed => (guestTarget = "pinned_root")
  /\ guestWriteAllowed => (guestTarget = "pinned_root")

AgentAuthorityAndOwnershipBounds ==
  /\ agentAccessMode = "web_view"
  /\ agentRequireApproval
  /\ agentHistoryMode \in {"none", "thread_only"}
  /\ ~agentStaleCommitted

ChannelOwnerRevokeBounds ==
  /\ revokeCommittedValid
  /\ ~nonAdminBlockCommitted

AtomicTopicAndNoticeBounds ==
  /\ ~orphanedTopic
  /\ ~silentAgentInvite

ShareLinkSafety ==
  /\ WebViewTtlAndThreadOnlyBounds
  /\ AgentAuthorityAndOwnershipBounds
  /\ ChannelOwnerRevokeBounds
  /\ AtomicTopicAndNoticeBounds

Init ==
  /\ clock = 0
  /\ hardDeadline = 2
  /\ rotatedExpiry = 0
  /\ rotatedPastDeadline = FALSE
  /\ ttlBoundValid = TRUE
  /\ guestTarget = "none"
  /\ guestReadAllowed = FALSE
  /\ guestWriteAllowed = FALSE
  /\ agentOwner = "owner_a"
  /\ ownerManagesChannel = TRUE
  /\ authorizedBy = "none"
  /\ agentRequireApproval = TRUE
  /\ agentHistoryMode = "thread_only"
  /\ agentAccessMode = "web_view"
  /\ agentStaleCommitted = FALSE
  /\ contactChannelOwned = TRUE
  /\ callerIsAdmin = FALSE
  /\ revokeCommittedValid = TRUE
  /\ nonAdminBlockCommitted = FALSE
  /\ txPhase = "idle"
  /\ topicPosted = FALSE
  /\ inviteInserted = FALSE
  /\ noticePosted = FALSE
  /\ orphanedTopic = FALSE
  /\ silentAgentInvite = FALSE

EvaluateShareLink ==
  /\ \E ttlOk \in BOOLEAN, mode \in AccessModes, reqApp \in BOOLEAN, hist \in AgentHistoryModes :
       LET admitted == ttlOk /\ mode = "web_view" /\ reqApp /\ hist \in {"none", "thread_only"}
       IN IF admitted
            THEN /\ ttlBoundValid' = ttlOk
                 /\ agentAccessMode' = mode
                 /\ agentRequireApproval' = reqApp
                 /\ agentHistoryMode' = hist
            ELSE UNCHANGED <<ttlBoundValid, agentAccessMode, agentRequireApproval, agentHistoryMode>>
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

AdvanceClock ==
  /\ clock < 3
  /\ clock' = clock + 1
  /\ UNCHANGED <<
       hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

RotateCredential ==
  /\ \E reqEnd \in 1..3 :
       IF clock < hardDeadline
         THEN /\ LET clamped == IF reqEnd <= hardDeadline THEN reqEnd ELSE hardDeadline
                 IN rotatedExpiry' = clamped
              /\ rotatedPastDeadline' = FALSE
         ELSE /\ rotatedExpiry' = rotatedExpiry
              /\ rotatedPastDeadline' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

CheckThreadOnlyAccess ==
  /\ \E tgt \in {"pinned_root", "other_root", "future_root"}, writeOp \in BOOLEAN :
       LET visible == (tgt = "pinned_root")
       IN /\ guestTarget' = tgt
          /\ guestReadAllowed' = (~writeOp /\ visible)
          /\ guestWriteAllowed' = (writeOp /\ visible)
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

ChangeAgentOwnership ==
  /\ \E nextOwner \in Owners, manages \in BOOLEAN :
       /\ agentOwner' = nextOwner
       /\ ownerManagesChannel' = manages
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       authorizedBy, agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

AgentManageShareLink ==
  /\ authorizedBy # "none"
  /\ LET allowed == (agentOwner = authorizedBy /\ ownerManagesChannel)
     IN IF allowed
          THEN agentStaleCommitted' = FALSE
          ELSE agentStaleCommitted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

EvaluateContactRevoke ==
  /\ \E isAdmin \in BOOLEAN, ownsChan \in BOOLEAN, act \in {"revoke", "block", "unblock"} :
       LET allowRevoke == (act = "revoke" /\ (isAdmin \/ ownsChan))
           allowBlock == (act \in {"block", "unblock"} /\ isAdmin)
       IN /\ callerIsAdmin' = isAdmin
          /\ contactChannelOwned' = ownsChan
          /\ revokeCommittedValid' = IF allowRevoke THEN (isAdmin \/ ownsChan) ELSE TRUE
          /\ nonAdminBlockCommitted' = IF allowBlock THEN ~isAdmin ELSE FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       txPhase, topicPosted, inviteInserted, noticePosted, orphanedTopic, silentAgentInvite
     >>

BeginAtomicShareTx ==
  /\ txPhase = "idle"
  /\ ownerManagesChannel
  /\ txPhase' = "prepared"
  /\ authorizedBy' = agentOwner
  /\ topicPosted' = FALSE
  /\ inviteInserted' = FALSE
  /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       orphanedTopic, silentAgentInvite
     >>

WriteTopicAndInvite ==
  /\ txPhase = "prepared"
  /\ txPhase' = "invite_written"
  /\ topicPosted' = TRUE
  /\ inviteInserted' = TRUE
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       noticePosted, orphanedTopic, silentAgentInvite
     >>

CompleteOrRollbackNotice ==
  /\ txPhase = "invite_written"
  /\ \E noticeOk \in BOOLEAN :
       IF noticeOk
         THEN /\ txPhase' = "committed"
              /\ noticePosted' = TRUE
              /\ orphanedTopic' = FALSE
              /\ silentAgentInvite' = FALSE
              /\ UNCHANGED <<topicPosted, inviteInserted>>
         ELSE /\ LET rollbackClearsTopic == TRUE
                     rollbackClearsInvite == TRUE
                 IN /\ txPhase' = "idle"
                    /\ topicPosted' = ~rollbackClearsTopic
                    /\ inviteInserted' = ~rollbackClearsInvite
                    /\ noticePosted' = FALSE
                    /\ orphanedTopic' = ~rollbackClearsTopic
                    /\ silentAgentInvite' = ~rollbackClearsInvite
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted
     >>

ResetAtomicShareTx ==
  /\ txPhase = "committed"
  /\ txPhase' = "idle"
  /\ topicPosted' = FALSE
  /\ inviteInserted' = FALSE
  /\ noticePosted' = FALSE
  /\ UNCHANGED <<
       clock, hardDeadline, rotatedExpiry, rotatedPastDeadline, ttlBoundValid,
       guestTarget, guestReadAllowed, guestWriteAllowed,
       agentOwner, ownerManagesChannel, authorizedBy,
       agentRequireApproval, agentHistoryMode, agentAccessMode, agentStaleCommitted,
       contactChannelOwned, callerIsAdmin, revokeCommittedValid, nonAdminBlockCommitted,
       orphanedTopic, silentAgentInvite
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
  \/ WriteTopicAndInvite
  \/ CompleteOrRollbackNotice
  \/ ResetAtomicShareTx

Spec == Init /\ [][Next]_vars
====
