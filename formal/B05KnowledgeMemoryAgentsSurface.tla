---- MODULE B05KnowledgeMemoryAgentsSurface ----

VARIABLES
  memoryVersionState,
  memoryWriteAllowed,
  memoryHasHiddenSources,
  memorySourcesSubmitted,
  knowledgeOutcome,
  knowledgeContentSent,
  urlMode,
  urlParamSynced,
  directoryTab,
  directoryHasDomains,
  sourcesQueryFired,
  agentCanManage,
  agentTargetKind,
  adminEditAllowed,
  convKind,
  convArchived,
  convLeaveAllowed,
  convExternalAddAllowed,
  instrCanPublish,
  instrPublishAllowed

vars == <<
  memoryVersionState,
  memoryWriteAllowed,
  memoryHasHiddenSources,
  memorySourcesSubmitted,
  knowledgeOutcome,
  knowledgeContentSent,
  urlMode,
  urlParamSynced,
  directoryTab,
  directoryHasDomains,
  sourcesQueryFired,
  agentCanManage,
  agentTargetKind,
  adminEditAllowed,
  convKind,
  convArchived,
  convLeaveAllowed,
  convExternalAddAllowed,
  instrCanPublish,
  instrPublishAllowed
>>

MemoryVersionStates == {"aligned", "drifted", "target_drifted", "unavailable"}
KnowledgeOutcomes == {"answered", "partial", "unknown", "restricted", "declined"}
UrlModes == {"embedded_locked", "standalone_invalid", "standalone_uuid"}
DirectoryTabs == {"agents", "sources"}
AgentTargetKinds == {"human", "agent", "service"}
ConvKinds == {"channel", "group_dm", "one_to_one_dm"}

TypeOK ==
  /\ memoryVersionState \in MemoryVersionStates
  /\ memoryWriteAllowed \in BOOLEAN
  /\ memoryHasHiddenSources \in BOOLEAN
  /\ memorySourcesSubmitted \in BOOLEAN
  /\ knowledgeOutcome \in KnowledgeOutcomes
  /\ knowledgeContentSent \in BOOLEAN
  /\ urlMode \in UrlModes
  /\ urlParamSynced \in BOOLEAN
  /\ directoryTab \in DirectoryTabs
  /\ directoryHasDomains \in BOOLEAN
  /\ sourcesQueryFired \in BOOLEAN
  /\ agentCanManage \in BOOLEAN
  /\ agentTargetKind \in AgentTargetKinds
  /\ adminEditAllowed \in BOOLEAN
  /\ convKind \in ConvKinds
  /\ convArchived \in BOOLEAN
  /\ convLeaveAllowed \in BOOLEAN
  /\ convExternalAddAllowed \in BOOLEAN
  /\ instrCanPublish \in BOOLEAN
  /\ instrPublishAllowed \in BOOLEAN

MemoryVersionAndRedactionBounds ==
  /\ (memoryWriteAllowed => memoryVersionState = "aligned")
  /\ (memorySourcesSubmitted => ~memoryHasHiddenSources)

KnowledgeOutcomeAndUrlBounds ==
  /\ (knowledgeContentSent => knowledgeOutcome \in {"answered", "partial"})
  /\ (urlParamSynced => urlMode = "standalone_uuid")

AgentDirectoryAndAdminBounds ==
  /\ (sourcesQueryFired => (directoryTab = "sources" /\ directoryHasDomains))
  /\ (adminEditAllowed => (agentCanManage /\ agentTargetKind \in {"agent", "service"}))

ConversationMembershipBounds ==
  /\ (convLeaveAllowed => (~convArchived /\ convKind /= "one_to_one_dm"))
  /\ (convExternalAddAllowed => (~convArchived /\ convKind = "channel"))
  /\ (instrPublishAllowed => (instrCanPublish /\ ~convArchived))

Init ==
  /\ memoryVersionState = "aligned"
  /\ memoryWriteAllowed = TRUE
  /\ memoryHasHiddenSources = FALSE
  /\ memorySourcesSubmitted = TRUE
  /\ knowledgeOutcome = "answered"
  /\ knowledgeContentSent = TRUE
  /\ urlMode = "standalone_uuid"
  /\ urlParamSynced = TRUE
  /\ directoryTab = "agents"
  /\ directoryHasDomains = FALSE
  /\ sourcesQueryFired = FALSE
  /\ agentCanManage = TRUE
  /\ agentTargetKind = "agent"
  /\ adminEditAllowed = TRUE
  /\ convKind = "channel"
  /\ convArchived = FALSE
  /\ convLeaveAllowed = TRUE
  /\ convExternalAddAllowed = TRUE
  /\ instrCanPublish = TRUE
  /\ instrPublishAllowed = TRUE

EvaluateMemoryGuard(verState, hasHidden) ==
  /\ verState \in MemoryVersionStates
  /\ hasHidden \in BOOLEAN
  /\ LET
       allowWrite == verState = "aligned"
       allowSources == ~hasHidden
     IN
       /\ memoryVersionState' = verState
       /\ memoryWriteAllowed' = allowWrite
       /\ memoryHasHiddenSources' = hasHidden
       /\ memorySourcesSubmitted' = allowSources
       /\ UNCHANGED <<
            knowledgeOutcome, knowledgeContentSent,
            urlMode, urlParamSynced,
            directoryTab, directoryHasDomains, sourcesQueryFired,
            agentCanManage, agentTargetKind, adminEditAllowed,
            convKind, convArchived, convLeaveAllowed, convExternalAddAllowed,
            instrCanPublish, instrPublishAllowed
          >>

BuildKnowledgeAnswer(outcome) ==
  /\ outcome \in KnowledgeOutcomes
  /\ LET
       sendContent == outcome \in {"answered", "partial"}
     IN
       /\ knowledgeOutcome' = outcome
       /\ knowledgeContentSent' = sendContent
       /\ UNCHANGED <<
            memoryVersionState, memoryWriteAllowed, memoryHasHiddenSources, memorySourcesSubmitted,
            urlMode, urlParamSynced,
            directoryTab, directoryHasDomains, sourcesQueryFired,
            agentCanManage, agentTargetKind, adminEditAllowed,
            convKind, convArchived, convLeaveAllowed, convExternalAddAllowed,
            instrCanPublish, instrPublishAllowed
          >>

SyncStandaloneUrl(mode) ==
  /\ mode \in UrlModes
  /\ LET
       allowSync == mode = "standalone_uuid"
     IN
       /\ urlMode' = mode
       /\ urlParamSynced' = allowSync
       /\ UNCHANGED <<
            memoryVersionState, memoryWriteAllowed, memoryHasHiddenSources, memorySourcesSubmitted,
            knowledgeOutcome, knowledgeContentSent,
            directoryTab, directoryHasDomains, sourcesQueryFired,
            agentCanManage, agentTargetKind, adminEditAllowed,
            convKind, convArchived, convLeaveAllowed, convExternalAddAllowed,
            instrCanPublish, instrPublishAllowed
          >>

EvaluateAgentDirectory(tab, hasDomains) ==
  /\ tab \in DirectoryTabs
  /\ hasDomains \in BOOLEAN
  /\ LET
       fireSources == tab = "sources" /\ hasDomains
     IN
       /\ directoryTab' = tab
       /\ directoryHasDomains' = hasDomains
       /\ sourcesQueryFired' = fireSources
       /\ UNCHANGED <<
            memoryVersionState, memoryWriteAllowed, memoryHasHiddenSources, memorySourcesSubmitted,
            knowledgeOutcome, knowledgeContentSent,
            urlMode, urlParamSynced,
            agentCanManage, agentTargetKind, adminEditAllowed,
            convKind, convArchived, convLeaveAllowed, convExternalAddAllowed,
            instrCanPublish, instrPublishAllowed
          >>

EvaluateAdminProfileEdit(canManage, kind) ==
  /\ canManage \in BOOLEAN
  /\ kind \in AgentTargetKinds
  /\ LET
       allowAdminEdit == canManage /\ kind \in {"agent", "service"}
     IN
       /\ agentCanManage' = canManage
       /\ agentTargetKind' = kind
       /\ adminEditAllowed' = allowAdminEdit
       /\ UNCHANGED <<
            memoryVersionState, memoryWriteAllowed, memoryHasHiddenSources, memorySourcesSubmitted,
            knowledgeOutcome, knowledgeContentSent,
            urlMode, urlParamSynced,
            directoryTab, directoryHasDomains, sourcesQueryFired,
            convKind, convArchived, convLeaveAllowed, convExternalAddAllowed,
            instrCanPublish, instrPublishAllowed
          >>

EvaluateConversationActions(kind, archived, canPub) ==
  /\ kind \in ConvKinds
  /\ archived \in BOOLEAN
  /\ canPub \in BOOLEAN
  /\ LET
       allowLeave == ~archived /\ kind /= "one_to_one_dm"
       allowExternalAdd == ~archived /\ kind = "channel"
       allowPublish == canPub /\ ~archived
     IN
       /\ convKind' = kind
       /\ convArchived' = archived
       /\ convLeaveAllowed' = allowLeave
       /\ convExternalAddAllowed' = allowExternalAdd
       /\ instrCanPublish' = canPub
       /\ instrPublishAllowed' = allowPublish
       /\ UNCHANGED <<
            memoryVersionState, memoryWriteAllowed, memoryHasHiddenSources, memorySourcesSubmitted,
            knowledgeOutcome, knowledgeContentSent,
            urlMode, urlParamSynced,
            directoryTab, directoryHasDomains, sourcesQueryFired,
            agentCanManage, agentTargetKind, adminEditAllowed
          >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E v \in MemoryVersionStates, h \in BOOLEAN : EvaluateMemoryGuard(v, h)
  \/ \E o \in KnowledgeOutcomes : BuildKnowledgeAnswer(o)
  \/ \E m \in UrlModes : SyncStandaloneUrl(m)
  \/ \E t \in DirectoryTabs, d \in BOOLEAN : EvaluateAgentDirectory(t, d)
  \/ \E c \in BOOLEAN, k \in AgentTargetKinds : EvaluateAdminProfileEdit(c, k)
  \/ \E ck \in ConvKinds, a \in BOOLEAN, p \in BOOLEAN : EvaluateConversationActions(ck, a, p)
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
