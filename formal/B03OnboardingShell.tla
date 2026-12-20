---- MODULE B03OnboardingShell ----
EXTENDS Naturals, FiniteSets

VARIABLES
  viewport,
  drawerOpen,
  drawerMounted,
  quickOpen,
  desktopSidebarMode,
  lastOpenMode,
  renderMode,
  callerRole,
  effectiveKind,
  selectedPreset,
  selectedChannels,
  joinGeneral,
  senderKind,
  senderProvider,
  badgeVisible,
  badgeLabel

vars == <<
  viewport,
  drawerOpen,
  drawerMounted,
  quickOpen,
  desktopSidebarMode,
  lastOpenMode,
  renderMode,
  callerRole,
  effectiveKind,
  selectedPreset,
  selectedChannels,
  joinGeneral,
  senderKind,
  senderProvider,
  badgeVisible,
  badgeLabel
>>

Viewports == {"desktop", "mobile"}
DesktopModes == {"expanded", "minimized", "collapsed"}
OpenModes == {"expanded", "minimized"}
RenderModes == {"expanded", "minimized", "collapsed", "unmounted"}
Roles == {"owner", "admin", "member"}
Kinds == {"agent", "service"}
Presets == {"claude-code", "custom"}
ChannelIds == {"pub1", "pub2", "priv_owned", "priv_other", "archived"}
SenderKinds == {"human", "agent", "service", "external_contact"}
ProviderKinds == {"preset", "unknown"}
BadgeLabels == {"none", "preset_short", "agent_fallback", "service", "external"}
MaxExtraChannels == 2

ComputeRenderMode(dOpen, dMounted, dMode) ==
  IF dOpen \/ dMounted THEN "unmounted" ELSE dMode

TypeOK ==
  /\ viewport \in Viewports
  /\ drawerOpen \in BOOLEAN
  /\ drawerMounted \in BOOLEAN
  /\ quickOpen \in BOOLEAN
  /\ desktopSidebarMode \in DesktopModes
  /\ lastOpenMode \in OpenModes
  /\ renderMode \in RenderModes
  /\ callerRole \in Roles
  /\ effectiveKind \in Kinds
  /\ selectedPreset \in Presets
  /\ selectedChannels \subseteq ChannelIds
  /\ joinGeneral \in BOOLEAN
  /\ senderKind \in SenderKinds
  /\ senderProvider \in ProviderKinds
  /\ badgeVisible \in BOOLEAN
  /\ badgeLabel \in BadgeLabels

SidebarShellAndLandmarkBounds ==
  /\ (viewport = "desktop") => ~drawerOpen
  /\ drawerOpen => drawerMounted
  /\ ~(drawerOpen /\ quickOpen)
  /\ (drawerOpen \/ drawerMounted) => (renderMode = "unmounted")
  /\ (~drawerOpen /\ ~drawerMounted) => (renderMode = desktopSidebarMode)
  /\ (desktopSidebarMode \in OpenModes) => (lastOpenMode = desktopSidebarMode)

OnboardingPolicyAndEnrollmentBounds ==
  /\ (callerRole = "member") => (effectiveKind = "agent")
  /\ ~("priv_other" \in selectedChannels)
  /\ ~("archived" \in selectedChannels)
  /\ Cardinality(selectedChannels) <= MaxExtraChannels

SenderBadgeProjectionBounds ==
  /\ (senderKind = "human") => (~badgeVisible /\ badgeLabel = "none")
  /\ (senderKind = "agent" /\ senderProvider = "preset") => (badgeVisible /\ badgeLabel = "preset_short")
  /\ (senderKind = "agent" /\ senderProvider # "preset") => (badgeVisible /\ badgeLabel = "agent_fallback")
  /\ (senderKind = "service") => (badgeVisible /\ badgeLabel = "service")
  /\ (senderKind = "external_contact") => (badgeVisible /\ badgeLabel = "external")

Safety ==
  /\ SidebarShellAndLandmarkBounds
  /\ OnboardingPolicyAndEnrollmentBounds
  /\ SenderBadgeProjectionBounds

Init ==
  /\ viewport = "desktop"
  /\ drawerOpen = FALSE
  /\ drawerMounted = FALSE
  /\ quickOpen = FALSE
  /\ desktopSidebarMode = "expanded"
  /\ lastOpenMode = "expanded"
  /\ renderMode = "expanded"
  /\ callerRole = "member"
  /\ effectiveKind = "agent"
  /\ selectedPreset = "claude-code"
  /\ selectedChannels = {}
  /\ joinGeneral = TRUE
  /\ senderKind = "human"
  /\ senderProvider = "unknown"
  /\ badgeVisible = FALSE
  /\ badgeLabel = "none"

ChangeViewport ==
  \E nextVp \in Viewports :
    LET nextDrawer == IF nextVp = "desktop" THEN FALSE ELSE drawerOpen
        nextRender == ComputeRenderMode(nextDrawer, drawerMounted, desktopSidebarMode)
    IN
      /\ viewport' = nextVp
      /\ drawerOpen' = nextDrawer
      /\ renderMode' = nextRender
      /\ UNCHANGED <<drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

SetMobileDrawer ==
  \E reqOpen \in BOOLEAN :
    LET nextOpen == IF viewport = "mobile" THEN reqOpen ELSE FALSE
        nextMounted == IF nextOpen THEN TRUE ELSE drawerMounted
        nextQuick == IF nextOpen THEN FALSE ELSE quickOpen
        nextRender == ComputeRenderMode(nextOpen, nextMounted, desktopSidebarMode)
    IN
      /\ drawerOpen' = nextOpen
      /\ drawerMounted' = nextMounted
      /\ quickOpen' = nextQuick
      /\ renderMode' = nextRender
      /\ UNCHANGED <<viewport, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

FinishDrawerExit ==
  /\ ~drawerOpen
  /\ drawerMounted
  /\ drawerMounted' = FALSE
  /\ renderMode' = desktopSidebarMode
  /\ UNCHANGED <<viewport, drawerOpen, quickOpen, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleQuickSwitch ==
  LET nextQuick == ~quickOpen
      nextOpen == IF nextQuick THEN FALSE ELSE drawerOpen
      nextRender == ComputeRenderMode(nextOpen, drawerMounted, desktopSidebarMode)
  IN
    /\ quickOpen' = nextQuick
    /\ drawerOpen' = nextOpen
    /\ renderMode' = nextRender
    /\ UNCHANGED <<viewport, drawerMounted, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

SetDesktopSidebarMode ==
  \E nextMode \in DesktopModes :
    LET nextLastOpen ==
          IF nextMode = "collapsed"
            THEN IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE desktopSidebarMode
            ELSE nextMode
        nextRender == ComputeRenderMode(drawerOpen, drawerMounted, nextMode)
    IN
      /\ desktopSidebarMode' = nextMode
      /\ lastOpenMode' = nextLastOpen
      /\ renderMode' = nextRender
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleDesktopCollapse ==
  LET nextMode ==
        IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE "collapsed"
      nextLastOpen ==
        IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE desktopSidebarMode
      nextRender == ComputeRenderMode(drawerOpen, drawerMounted, nextMode)
  IN
    /\ desktopSidebarMode' = nextMode
    /\ lastOpenMode' = nextLastOpen
    /\ renderMode' = nextRender
    /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

SwitchCallerRole ==
  \E nextRole \in Roles :
    LET nextKind == IF nextRole = "member" THEN "agent" ELSE effectiveKind
    IN
      /\ callerRole' = nextRole
      /\ effectiveKind' = nextKind
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

RequestParticipantKind ==
  \E reqKind \in Kinds :
    LET resolvedKind == IF callerRole = "member" THEN "agent" ELSE reqKind
    IN
      /\ effectiveKind' = resolvedKind
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, callerRole, selectedPreset, selectedChannels, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

SelectOnboardingPreset ==
  \E nextPreset \in Presets :
    /\ selectedPreset' = nextPreset
    /\ joinGeneral' = TRUE
    /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, callerRole, effectiveKind, selectedChannels, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleExtraChannel ==
  \E ch \in ChannelIds :
    LET eligible == ch \in {"pub1", "pub2", "priv_owned"}
        withinCap == Cardinality(selectedChannels) < MaxExtraChannels
        nextChannels ==
          IF ch \in selectedChannels THEN selectedChannels \ {ch}
          ELSE IF eligible /\ withinCap THEN selectedChannels \cup {ch}
          ELSE selectedChannels
    IN
      /\ selectedChannels' = nextChannels
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, callerRole, effectiveKind, selectedPreset, joinGeneral, senderKind, senderProvider, badgeVisible, badgeLabel>>

ProjectSenderBadge ==
  \E sk \in SenderKinds, sp \in ProviderKinds :
    LET visible == sk # "human"
        label ==
          IF sk = "human" THEN "none"
          ELSE IF sk = "agent" THEN (IF sp = "preset" THEN "preset_short" ELSE "agent_fallback")
          ELSE IF sk = "service" THEN "service"
          ELSE "external"
    IN
      /\ senderKind' = sk
      /\ senderProvider' = sp
      /\ badgeVisible' = visible
      /\ badgeLabel' = label
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, callerRole, effectiveKind, selectedPreset, selectedChannels, joinGeneral>>

Next ==
  \/ ChangeViewport
  \/ SetMobileDrawer
  \/ FinishDrawerExit
  \/ ToggleQuickSwitch
  \/ SetDesktopSidebarMode
  \/ ToggleDesktopCollapse
  \/ SwitchCallerRole
  \/ RequestParticipantKind
  \/ SelectOnboardingPreset
  \/ ToggleExtraChannel
  \/ ProjectSenderBadge

Spec ==
  /\ Init
  /\ [][Next]_vars

====
