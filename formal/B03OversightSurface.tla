---- MODULE B03OversightSurface ----
EXTENDS Naturals

VARIABLES
  ownedActiveAgent,
  sidebarCount,
  sidebarHasMemberOrChannel,
  redirectProbeKind,
  redirectTargetKind,
  redirectOutcome,
  oversightPageOpen,
  writeControlsVisible,
  artefactRestricted,
  artefactDownloadAllowed,
  memberActionKind,
  sseStreamCount,
  sseHasConversationScope

vars == <<
  ownedActiveAgent,
  sidebarCount,
  sidebarHasMemberOrChannel,
  redirectProbeKind,
  redirectTargetKind,
  redirectOutcome,
  oversightPageOpen,
  writeControlsVisible,
  artefactRestricted,
  artefactDownloadAllowed,
  memberActionKind,
  sseStreamCount,
  sseHasConversationScope
>>

ProbeKinds == {"dm_route", "channel_route"}
TargetKinds == {"dm", "group_dm", "public_channel", "private_channel"}
RedirectOutcomes == {"none", "communications", "not_found"}
SidebarCandidateKinds == {"non_member_dm", "member_or_channel"}
CandidateCounts == {0, 5, 15, 16}
MemberActions == {"owned_mcp", "pat_issue", "rotate", "secrets", "patch_dest"}

TypeOK ==
  /\ ownedActiveAgent \in BOOLEAN
  /\ sidebarCount \in 0..16
  /\ sidebarHasMemberOrChannel \in BOOLEAN
  /\ redirectProbeKind \in ProbeKinds
  /\ redirectTargetKind \in TargetKinds
  /\ redirectOutcome \in RedirectOutcomes
  /\ oversightPageOpen \in BOOLEAN
  /\ writeControlsVisible \in BOOLEAN
  /\ artefactRestricted \in BOOLEAN
  /\ artefactDownloadAllowed \in BOOLEAN
  /\ memberActionKind \in {"none"} \cup MemberActions
  /\ sseStreamCount \in 0..2
  /\ sseHasConversationScope \in BOOLEAN

SidebarAndRedirectBounds ==
  /\ sidebarCount <= 15
  /\ ~sidebarHasMemberOrChannel
  /\ (sidebarCount > 0 => ownedActiveAgent)
  /\ (redirectOutcome = "communications") =>
       /\ ownedActiveAgent
       /\ ( \/ (redirectProbeKind = "dm_route" /\ redirectTargetKind \in {"dm", "group_dm"})
            \/ (redirectProbeKind = "channel_route" /\ redirectTargetKind \in {"public_channel", "private_channel"}) )

ReadOnlyAndArtefactBounds ==
  /\ ~writeControlsVisible
  /\ (oversightPageOpen => ownedActiveAgent)
  /\ (artefactDownloadAllowed => (ownedActiveAgent /\ ~artefactRestricted))

MemberConnectionBounds ==
  (memberActionKind /= "none") => (memberActionKind = "owned_mcp")

SingleOversightStream ==
  /\ sseStreamCount <= 1
  /\ ~sseHasConversationScope

Init ==
  /\ ownedActiveAgent = TRUE
  /\ sidebarCount = 0
  /\ sidebarHasMemberOrChannel = FALSE
  /\ redirectProbeKind = "dm_route"
  /\ redirectTargetKind = "dm"
  /\ redirectOutcome = "none"
  /\ oversightPageOpen = FALSE
  /\ writeControlsVisible = FALSE
  /\ artefactRestricted = FALSE
  /\ artefactDownloadAllowed = FALSE
  /\ memberActionKind = "none"
  /\ sseStreamCount = 0
  /\ sseHasConversationScope = FALSE

SelectSidebarDms(n, kind) ==
  /\ n \in CandidateCounts
  /\ kind \in SidebarCandidateKinds
  /\ LET
       capped == IF ownedActiveAgent /\ kind = "non_member_dm" THEN (IF n > 15 THEN 15 ELSE n) ELSE 0
     IN
       /\ sidebarCount' = capped
       /\ sidebarHasMemberOrChannel' = FALSE
       /\ UNCHANGED <<
            ownedActiveAgent, redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, writeControlsVisible, artefactRestricted, artefactDownloadAllowed,
            memberActionKind, sseStreamCount, sseHasConversationScope
          >>

ResolveRouteRedirect(probe, target) ==
  /\ probe \in ProbeKinds
  /\ target \in TargetKinds
  /\ LET
       kindMatches ==
         ownedActiveAgent /\
         ( \/ (probe = "dm_route" /\ target \in {"dm", "group_dm"})
           \/ (probe = "channel_route" /\ target \in {"public_channel", "private_channel"}) )
     IN
       /\ redirectProbeKind' = probe
       /\ redirectTargetKind' = target
       /\ redirectOutcome' = IF kindMatches THEN "communications" ELSE "not_found"
       /\ UNCHANGED <<
            ownedActiveAgent, sidebarCount, sidebarHasMemberOrChannel,
            oversightPageOpen, writeControlsVisible, artefactRestricted, artefactDownloadAllowed,
            memberActionKind, sseStreamCount, sseHasConversationScope
          >>

CheckArtefactDownload(restricted) ==
  /\ restricted \in BOOLEAN
  /\ LET
       allowBinary == ownedActiveAgent /\ ~restricted
     IN
       /\ oversightPageOpen' = ownedActiveAgent
       /\ writeControlsVisible' = FALSE
       /\ artefactRestricted' = restricted
       /\ artefactDownloadAllowed' = allowBinary
       /\ UNCHANGED <<
            ownedActiveAgent, sidebarCount, sidebarHasMemberOrChannel,
            redirectProbeKind, redirectTargetKind, redirectOutcome,
            memberActionKind, sseStreamCount, sseHasConversationScope
          >>

EvaluateMemberConnectionAction(action) ==
  /\ action \in MemberActions
  /\ LET
       allowedMemberAction == action = "owned_mcp"
     IN
       /\ memberActionKind' = IF allowedMemberAction THEN action ELSE "none"
       /\ UNCHANGED <<
            ownedActiveAgent, sidebarCount, sidebarHasMemberOrChannel,
            redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, writeControlsVisible, artefactRestricted, artefactDownloadAllowed,
            sseStreamCount, sseHasConversationScope
          >>

OpenOversightStream(scoped) ==
  /\ scoped \in BOOLEAN
  /\ LET
       acceptTicket == ~scoped /\ sseStreamCount = 0
     IN
       /\ IF acceptTicket
          THEN /\ sseStreamCount' = sseStreamCount + 1
               /\ sseHasConversationScope' = scoped
          ELSE UNCHANGED <<sseStreamCount, sseHasConversationScope>>
       /\ UNCHANGED <<
            ownedActiveAgent, sidebarCount, sidebarHasMemberOrChannel,
            redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, writeControlsVisible, artefactRestricted, artefactDownloadAllowed,
            memberActionKind
          >>

LoseOwnedAgentAccess ==
  /\ ownedActiveAgent = TRUE
  /\ ownedActiveAgent' = FALSE
  /\ sidebarCount' = 0
  /\ sidebarHasMemberOrChannel' = FALSE
  /\ redirectOutcome' = "not_found"
  /\ oversightPageOpen' = FALSE
  /\ writeControlsVisible' = FALSE
  /\ artefactDownloadAllowed' = FALSE
  /\ UNCHANGED <<
       redirectProbeKind, redirectTargetKind, artefactRestricted,
       memberActionKind, sseStreamCount, sseHasConversationScope
     >>

RegainOwnedAgentAccess ==
  /\ ownedActiveAgent = FALSE
  /\ ownedActiveAgent' = TRUE
  /\ UNCHANGED <<
       sidebarCount, sidebarHasMemberOrChannel,
       redirectProbeKind, redirectTargetKind, redirectOutcome,
       oversightPageOpen, writeControlsVisible, artefactRestricted, artefactDownloadAllowed,
       memberActionKind, sseStreamCount, sseHasConversationScope
     >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E n \in CandidateCounts, k \in SidebarCandidateKinds : SelectSidebarDms(n, k)
  \/ \E p \in ProbeKinds, t \in TargetKinds : ResolveRouteRedirect(p, t)
  \/ \E r \in BOOLEAN : CheckArtefactDownload(r)
  \/ \E a \in MemberActions : EvaluateMemberConnectionAction(a)
  \/ \E s \in BOOLEAN : OpenOversightStream(s)
  \/ LoseOwnedAgentAccess
  \/ RegainOwnedAgentAccess
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
