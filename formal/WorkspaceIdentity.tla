------------------------ MODULE WorkspaceIdentity ------------------------
EXTENDS Naturals

Workspaces == {1, 2}
OptionalWorkspaces == {0, 1, 2}
CanonicalSlugs == {"alpha", "alex"}
StoredSlugs == {"none", "alpha", "alex", "legacy_bad"}
InputSlugs == {"alpha", "alex", "legacy_bad", "blocked"}
CleanNames == {"MakeTest", "Alex"}
StoredNames == {"none", "MakeTest", "Alex"}
InputNames == {"MakeTest", "Alex", "Blocked"}
CallerRoles == {"owner", "member", "revoked"}
WriteLocks == {"writable", "locked"}
EntryAuthStates == {"ok", "unauth_401", "unavailable_503"}
EntryOutcomes == {"none", "login", "unavailable", "onboarding", "ws1", "ws2"}
ConvCandidates == {"none", "open_member", "archived_channel", "oversight_agent_dm", "foreign"}

VARIABLES
  wsExists,
  wsSlug,
  wsName,
  createdSlug,
  createdName,
  callerRole,
  writeLock,
  renameCommitCount,
  auditCount,
  tabBoundWs,
  tabSlug,
  lastEntryOutcome,
  lastRestoredConv,
  namingViolationAdmitted,
  unauthorizedOrLockedRename,
  auditMismatch,
  slugCollisionOrReplayBreak,
  entryViolation,
  staleCrossTenantWrite

vars == <<
  wsExists,
  wsSlug,
  wsName,
  createdSlug,
  createdName,
  callerRole,
  writeLock,
  renameCommitCount,
  auditCount,
  tabBoundWs,
  tabSlug,
  lastEntryOutcome,
  lastRestoredConv,
  namingViolationAdmitted,
  unauthorizedOrLockedRename,
  auditMismatch,
  slugCollisionOrReplayBreak,
  entryViolation,
  staleCrossTenantWrite
>>

TypeOK ==
  /\ wsExists \in [Workspaces -> BOOLEAN]
  /\ wsSlug \in [Workspaces -> StoredSlugs]
  /\ wsName \in [Workspaces -> StoredNames]
  /\ createdSlug \in [Workspaces -> StoredSlugs]
  /\ createdName \in [Workspaces -> StoredNames]
  /\ callerRole \in CallerRoles
  /\ writeLock \in WriteLocks
  /\ renameCommitCount \in 0..2
  /\ auditCount \in 0..2
  /\ tabBoundWs \in OptionalWorkspaces
  /\ tabSlug \in StoredSlugs
  /\ lastEntryOutcome \in EntryOutcomes
  /\ lastRestoredConv \in ConvCandidates
  /\ namingViolationAdmitted \in BOOLEAN
  /\ unauthorizedOrLockedRename \in BOOLEAN
  /\ auditMismatch \in BOOLEAN
  /\ slugCollisionOrReplayBreak \in BOOLEAN
  /\ entryViolation \in BOOLEAN
  /\ staleCrossTenantWrite \in BOOLEAN

Init ==
  /\ wsExists = [w \in Workspaces |-> w = 1]
  /\ wsSlug = [w \in Workspaces |-> IF w = 1 THEN "legacy_bad" ELSE "none"]
  /\ wsName = [w \in Workspaces |-> IF w = 1 THEN "MakeTest" ELSE "none"]
  /\ createdSlug = [w \in Workspaces |-> IF w = 1 THEN "legacy_bad" ELSE "none"]
  /\ createdName = [w \in Workspaces |-> IF w = 1 THEN "MakeTest" ELSE "none"]
  /\ callerRole = "owner"
  /\ writeLock = "writable"
  /\ renameCommitCount = 0
  /\ auditCount = 0
  /\ tabBoundWs = 0
  /\ tabSlug = "none"
  /\ lastEntryOutcome = "none"
  /\ lastRestoredConv = "none"
  /\ namingViolationAdmitted = FALSE
  /\ unauthorizedOrLockedRename = FALSE
  /\ auditMismatch = FALSE
  /\ slugCollisionOrReplayBreak = FALSE
  /\ entryViolation = FALSE
  /\ staleCrossTenantWrite = FALSE

ValidateNaming(inputSlug, inputName) ==
  /\ inputSlug \in InputSlugs
  /\ inputName \in InputNames
  /\ IF inputSlug \notin CanonicalSlugs \/ inputName \notin CleanNames
       THEN namingViolationAdmitted' = FALSE
       ELSE namingViolationAdmitted' = namingViolationAdmitted
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, callerRole,
       writeLock, renameCommitCount, auditCount, tabBoundWs, tabSlug,
       lastEntryOutcome, lastRestoredConv, unauthorizedOrLockedRename,
       auditMismatch, slugCollisionOrReplayBreak, entryViolation,
       staleCrossTenantWrite
     >>

CreateWorkspace(slugChoice, nameChoice, isReplay) ==
  /\ slugChoice \in InputSlugs
  /\ nameChoice \in InputNames
  /\ isReplay \in BOOLEAN
  /\ IF ~isReplay
       THEN IF wsExists[2]
              THEN UNCHANGED <<
                     wsExists, wsSlug, wsName, createdSlug, createdName,
                     namingViolationAdmitted, slugCollisionOrReplayBreak
                   >>
              ELSE IF slugChoice \notin CanonicalSlugs \/ nameChoice \notin CleanNames
                THEN /\ namingViolationAdmitted' = FALSE
                     /\ UNCHANGED <<
                          wsExists, wsSlug, wsName, createdSlug, createdName,
                          slugCollisionOrReplayBreak
                        >>
                ELSE IF wsSlug[1] = slugChoice
                  THEN /\ slugCollisionOrReplayBreak' = FALSE
                       /\ UNCHANGED <<
                            wsExists, wsSlug, wsName, createdSlug, createdName,
                            namingViolationAdmitted
                          >>
                  ELSE /\ wsExists' = [wsExists EXCEPT ![2] = TRUE]
                       /\ wsSlug' = [wsSlug EXCEPT ![2] = slugChoice]
                       /\ wsName' = [wsName EXCEPT ![2] = nameChoice]
                       /\ createdSlug' = [createdSlug EXCEPT ![2] = slugChoice]
                       /\ createdName' = [createdName EXCEPT ![2] = nameChoice]
                       /\ UNCHANGED <<
                            namingViolationAdmitted, slugCollisionOrReplayBreak
                          >>
       ELSE IF wsExists[2] /\ slugChoice = createdSlug[2] /\ nameChoice = createdName[2]
         THEN /\ slugCollisionOrReplayBreak' = (
                   IF slugChoice # wsSlug[2] THEN FALSE ELSE slugCollisionOrReplayBreak
                 )
              /\ UNCHANGED <<
                   wsExists, wsSlug, wsName, createdSlug, createdName,
                   namingViolationAdmitted
                 >>
         ELSE UNCHANGED <<
                wsExists, wsSlug, wsName, createdSlug, createdName,
                namingViolationAdmitted, slugCollisionOrReplayBreak
              >>
  /\ UNCHANGED <<
       callerRole, writeLock, renameCommitCount, auditCount, tabBoundWs,
       tabSlug, lastEntryOutcome, lastRestoredConv, unauthorizedOrLockedRename,
       auditMismatch, entryViolation, staleCrossTenantWrite
     >>

RenameWorkspace(w, reqSlug, reqName) ==
  /\ w \in Workspaces
  /\ wsExists[w]
  /\ reqSlug \in InputSlugs
  /\ reqName \in InputNames
  /\ LET other == IF w = 1 THEN 2 ELSE 1
         slugChanged == reqSlug # wsSlug[w]
         nameChanged == reqName # wsName[w]
         slugOk == ~slugChanged \/ reqSlug \in CanonicalSlugs
         nameOk == ~nameChanged \/ reqName \in CleanNames
         slugTaken == slugChanged /\ wsExists[other] /\ wsSlug[other] = reqSlug
     IN
     IF callerRole # "owner" \/ writeLock # "writable"
       THEN /\ unauthorizedOrLockedRename' = FALSE
            /\ UNCHANGED <<
                 wsSlug, wsName, renameCommitCount, auditCount,
                 namingViolationAdmitted, auditMismatch,
                 slugCollisionOrReplayBreak
               >>
       ELSE IF ~slugChanged /\ ~nameChanged
         THEN /\ auditMismatch' = FALSE
              /\ UNCHANGED <<
                   wsSlug, wsName, renameCommitCount, auditCount,
                   namingViolationAdmitted, unauthorizedOrLockedRename,
                   slugCollisionOrReplayBreak
                 >>
         ELSE IF ~slugOk \/ ~nameOk
           THEN /\ namingViolationAdmitted' = (
                     IF slugChanged \/ nameChanged THEN FALSE ELSE namingViolationAdmitted
                   )
                /\ UNCHANGED <<
                     wsSlug, wsName, renameCommitCount, auditCount,
                     unauthorizedOrLockedRename, auditMismatch,
                     slugCollisionOrReplayBreak
                   >>
           ELSE IF slugTaken
             THEN /\ slugCollisionOrReplayBreak' = slugCollisionOrReplayBreak
                  /\ UNCHANGED <<
                       wsSlug, wsName, renameCommitCount, auditCount,
                       namingViolationAdmitted, unauthorizedOrLockedRename,
                       auditMismatch
                     >>
             ELSE IF renameCommitCount < 2
               THEN /\ wsSlug' = [wsSlug EXCEPT ![w] = reqSlug]
                    /\ wsName' = [wsName EXCEPT ![w] = reqName]
                    /\ renameCommitCount' = renameCommitCount + 1
                    /\ auditCount' = auditCount + 1
                    /\ UNCHANGED <<
                         namingViolationAdmitted, unauthorizedOrLockedRename,
                         auditMismatch, slugCollisionOrReplayBreak
                       >>
               ELSE UNCHANGED <<
                      wsSlug, wsName, renameCommitCount, auditCount,
                      namingViolationAdmitted, unauthorizedOrLockedRename,
                      auditMismatch, slugCollisionOrReplayBreak
                    >>
  /\ UNCHANGED <<
       wsExists, createdSlug, createdName, callerRole, writeLock, tabBoundWs,
       tabSlug, lastEntryOutcome, lastRestoredConv, entryViolation,
       staleCrossTenantWrite
     >>

ToggleWorkspaceLock ==
  /\ writeLock' = IF writeLock = "writable" THEN "locked" ELSE "writable"
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, callerRole,
       renameCommitCount, auditCount, tabBoundWs, tabSlug, lastEntryOutcome,
       lastRestoredConv, namingViolationAdmitted, unauthorizedOrLockedRename,
       auditMismatch, slugCollisionOrReplayBreak, entryViolation,
       staleCrossTenantWrite
     >>

DemoteOrRevokeCaller(nextRole) ==
  /\ nextRole \in CallerRoles
  /\ callerRole' = nextRole
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, writeLock,
       renameCommitCount, auditCount, tabBoundWs, tabSlug, lastEntryOutcome,
       lastRestoredConv, namingViolationAdmitted, unauthorizedOrLockedRename,
       auditMismatch, slugCollisionOrReplayBreak, entryViolation,
       staleCrossTenantWrite
     >>

OpenTab(w) ==
  /\ w \in Workspaces
  /\ wsExists[w]
  /\ tabBoundWs' = w
  /\ tabSlug' = wsSlug[w]
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, callerRole,
       writeLock, renameCommitCount, auditCount, lastEntryOutcome,
       lastRestoredConv, namingViolationAdmitted, unauthorizedOrLockedRename,
       auditMismatch, slugCollisionOrReplayBreak, entryViolation,
       staleCrossTenantWrite
     >>

StaleTabMutation ==
  /\ tabBoundWs \in Workspaces
  /\ tabSlug # "none"
  /\ LET resolvedWs ==
           IF wsExists[1] /\ wsSlug[1] = tabSlug THEN 1
           ELSE IF wsExists[2] /\ wsSlug[2] = tabSlug THEN 2
           ELSE 0
     IN
     IF resolvedWs # 0 /\ resolvedWs # tabBoundWs
       THEN staleCrossTenantWrite' = FALSE
       ELSE staleCrossTenantWrite' = staleCrossTenantWrite
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, callerRole,
       writeLock, renameCommitCount, auditCount, tabBoundWs, tabSlug,
       lastEntryOutcome, lastRestoredConv, namingViolationAdmitted,
       unauthorizedOrLockedRename, auditMismatch, slugCollisionOrReplayBreak,
       entryViolation
     >>

ResolveRootEntry(authState, cookieWs, convState) ==
  /\ authState \in EntryAuthStates
  /\ cookieWs \in OptionalWorkspaces
  /\ convState \in ConvCandidates
  /\ IF authState = "unauth_401"
       THEN /\ lastEntryOutcome' = "login"
            /\ lastRestoredConv' = "none"
            /\ entryViolation' = entryViolation
       ELSE IF authState = "unavailable_503"
         THEN /\ lastEntryOutcome' = "unavailable"
              /\ lastRestoredConv' = "none"
              /\ entryViolation' = FALSE
         ELSE /\ lastEntryOutcome' =
                   IF cookieWs = 2 /\ wsExists[2] THEN "ws2" ELSE "ws1"
              /\ lastRestoredConv' =
                   IF convState = "open_member" THEN "open_member" ELSE "none"
              /\ entryViolation' = entryViolation
  /\ UNCHANGED <<
       wsExists, wsSlug, wsName, createdSlug, createdName, callerRole,
       writeLock, renameCommitCount, auditCount, tabBoundWs, tabSlug,
       namingViolationAdmitted, unauthorizedOrLockedRename, auditMismatch,
       slugCollisionOrReplayBreak, staleCrossTenantWrite
     >>

Next ==
  \/ \E s \in InputSlugs, n \in InputNames : ValidateNaming(s, n)
  \/ \E s \in InputSlugs, n \in InputNames, r \in BOOLEAN : CreateWorkspace(s, n, r)
  \/ \E w \in Workspaces, s \in InputSlugs, n \in InputNames : RenameWorkspace(w, s, n)
  \/ ToggleWorkspaceLock
  \/ \E r \in CallerRoles : DemoteOrRevokeCaller(r)
  \/ \E w \in Workspaces : OpenTab(w)
  \/ StaleTabMutation
  \/ \E a \in EntryAuthStates, c \in OptionalWorkspaces, v \in ConvCandidates :
       ResolveRootEntry(a, c, v)

Spec == Init /\ [][Next]_vars

NamingAndChangedFieldSafe ==
  /\ ~namingViolationAdmitted
  /\ (wsExists[2] => (wsSlug[2] \in CanonicalSlugs /\ wsName[2] \in CleanNames))

RenameAuthLockAndAuditSafe ==
  /\ ~unauthorizedOrLockedRename
  /\ ~auditMismatch
  /\ auditCount = renameCommitCount

UniqueSlugAndCreateReplaySafe ==
  /\ ~slugCollisionOrReplayBreak
  /\ ((wsExists[1] /\ wsExists[2]) => (wsSlug[1] # wsSlug[2]))
  /\ (wsExists[2] => (createdSlug[2] \in CanonicalSlugs /\ createdName[2] \in CleanNames))

EntryAndSlugReuseSafe ==
  /\ ~entryViolation
  /\ ~staleCrossTenantWrite
  /\ (lastEntryOutcome = "ws2" => wsExists[2])
  /\ lastRestoredConv \in {"none", "open_member"}

WorkspaceIdentitySafety ==
  /\ NamingAndChangedFieldSafe
  /\ RenameAuthLockAndAuditSafe
  /\ UniqueSlugAndCreateReplaySafe
  /\ EntryAndSlugReuseSafe

=============================================================================
