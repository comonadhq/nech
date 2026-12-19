---- MODULE B03OversightSurface ----
EXTENDS Naturals

VARIABLES
  ownedActiveAgent,
  sidebarCount,
  sidebarAdmittedKind,
  redirectProbeKind,
  redirectTargetKind,
  redirectOutcome,
  oversightPageOpen,
  oversightControl,
  artefactRestricted,
  artefactDownloadAllowed,
  memberActionKind,
  sseStreamCount,
  sseHasConversationScope

vars == <<
  ownedActiveAgent,
  sidebarCount,
  sidebarAdmittedKind,
  redirectProbeKind,
  redirectTargetKind,
  redirectOutcome,
  oversightPageOpen,
  oversightControl,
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
SurfaceControls == {"read_view", "write_composer"}
CandidateCounts == {0, 5, 15, 16}
MemberActions == {"owned_mcp", "pat_issue", "rotate", "secrets", "patch_dest"}

TypeOK ==
  /\ ownedActiveAgent \in BOOLEAN
  /\ sidebarCount \in 0..16
  /\ sidebarAdmittedKind \in {"none"} \cup SidebarCandidateKinds
  /\ redirectProbeKind \in ProbeKinds
  /\ redirectTargetKind \in TargetKinds
  /\ redirectOutcome \in RedirectOutcomes
  /\ oversightPageOpen \in BOOLEAN
  /\ oversightControl \in {"none"} \cup SurfaceControls
  /\ artefactRestricted \in BOOLEAN
  /\ artefactDownloadAllowed \in BOOLEAN
  /\ memberActionKind \in {"none"} \cup MemberActions
  /\ sseStreamCount \in 0..2
  /\ sseHasConversationScope \in BOOLEAN

SidebarAndRedirectBounds ==
  /\ sidebarCount <= 15
  /\ sidebarAdmittedKind \in {"none", "non_member_dm"}
  /\ (sidebarCount > 0 => (ownedActiveAgent /\ sidebarAdmittedKind = "non_member_dm"))
  /\ (redirectOutcome = "communications") =>
       /\ ownedActiveAgent
       /\ ( \/ (redirectProbeKind = "dm_route" /\ redirectTargetKind \in {"dm", "group_dm"})
            \/ (redirectProbeKind = "channel_route" /\ redirectTargetKind \in {"public_channel", "private_channel"}) )

ReadOnlyAndArtefactBounds ==
  /\ oversightControl \in {"none", "read_view"}
  /\ (oversightPageOpen => ownedActiveAgent)
  /\ (oversightControl /= "none" => ownedActiveAgent)
  /\ (artefactDownloadAllowed => (ownedActiveAgent /\ ~artefactRestricted))

MemberConnectionBounds ==
  (memberActionKind /= "none") => (memberActionKind = "owned_mcp")

SingleOversightStream ==
  /\ sseStreamCount <= 1
  /\ ~sseHasConversationScope

Init ==
  /\ ownedActiveAgent = TRUE
  /\ sidebarCount = 0
  /\ sidebarAdmittedKind = "none"
  /\ redirectProbeKind = "dm_route"
  /\ redirectTargetKind = "dm"
  /\ redirectOutcome = "none"
  /\ oversightPageOpen = FALSE
  /\ oversightControl = "none"
  /\ artefactRestricted = FALSE
  /\ artefactDownloadAllowed = FALSE
  /\ memberActionKind = "none"
  /\ sseStreamCount = 0
  /\ sseHasConversationScope = FALSE

SelectSidebarDms(n, kind) ==
  /\ n \in CandidateCounts
  /\ kind \in SidebarCandidateKinds
  /\ LET
       admitCandidate == ownedActiveAgent /\ kind = "non_member_dm"
       capped == IF admitCandidate THEN (IF n > 15 THEN 15 ELSE n) ELSE 0
     IN
       /\ sidebarCount' = capped
       /\ sidebarAdmittedKind' = IF admitCandidate /\ capped > 0 THEN kind ELSE "none"
       /\ UNCHANGED <<
            ownedActiveAgent, redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, oversightControl, artefactRestricted, artefactDownloadAllowed,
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
            ownedActiveAgent, sidebarCount, sidebarAdmittedKind,
            oversightPageOpen, oversightControl, artefactRestricted, artefactDownloadAllowed,
            memberActionKind, sseStreamCount, sseHasConversationScope
          >>

CheckArtefactDownload(control, restricted) ==
  /\ control \in SurfaceControls
  /\ restricted \in BOOLEAN
  /\ LET
       allowControl == ownedActiveAgent /\ control = "read_view"
       allowBinary == ownedActiveAgent /\ ~restricted
     IN
       /\ oversightPageOpen' = ownedActiveAgent
       /\ oversightControl' = IF allowControl THEN control ELSE "none"
       /\ artefactRestricted' = restricted
       /\ artefactDownloadAllowed' = allowBinary
       /\ UNCHANGED <<
            ownedActiveAgent, sidebarCount, sidebarAdmittedKind,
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
            ownedActiveAgent, sidebarCount, sidebarAdmittedKind,
            redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, oversightControl, artefactRestricted, artefactDownloadAllowed,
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
            ownedActiveAgent, sidebarCount, sidebarAdmittedKind,
            redirectProbeKind, redirectTargetKind, redirectOutcome,
            oversightPageOpen, oversightControl, artefactRestricted, artefactDownloadAllowed,
            memberActionKind
          >>

LoseOwnedAgentAccess ==
  /\ ownedActiveAgent = TRUE
  /\ ownedActiveAgent' = FALSE
  /\ sidebarCount' = 0
  /\ sidebarAdmittedKind' = "none"
  /\ redirectOutcome' = "not_found"
  /\ oversightPageOpen' = FALSE
  /\ oversightControl' = "none"
  /\ artefactDownloadAllowed' = FALSE
  /\ UNCHANGED <<
       redirectProbeKind, redirectTargetKind, artefactRestricted,
       memberActionKind, sseStreamCount, sseHasConversationScope
     >>

RegainOwnedAgentAccess ==
  /\ ownedActiveAgent = FALSE
  /\ ownedActiveAgent' = TRUE
  /\ UNCHANGED <<
       sidebarCount, sidebarAdmittedKind,
       redirectProbeKind, redirectTargetKind, redirectOutcome,
       oversightPageOpen, oversightControl, artefactRestricted, artefactDownloadAllowed,
       memberActionKind, sseStreamCount, sseHasConversationScope
     >>

Stutter ==
  UNCHANGED vars

Next ==
  \/ \E n \in CandidateCounts, k \in SidebarCandidateKinds : SelectSidebarDms(n, k)
  \/ \E p \in ProbeKinds, t \in TargetKinds : ResolveRouteRedirect(p, t)
  \/ \E c \in SurfaceControls, r \in BOOLEAN : CheckArtefactDownload(c, r)
  \/ \E a \in MemberActions : EvaluateMemberConnectionAction(a)
  \/ \E s \in BOOLEAN : OpenOversightStream(s)
  \/ LoseOwnedAgentAccess
  \/ RegainOwnedAgentAccess
  \/ Stutter

Spec ==
  /\ Init
  /\ [][Next]_vars

====
