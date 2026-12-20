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
  frameSidebarMode,
  callerRole,
  effectiveKind,
  selectedChannels,
  adminMintActive,
  guidedMintActive,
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
  frameSidebarMode,
  callerRole,
  effectiveKind,
  selectedChannels,
  adminMintActive,
  guidedMintActive,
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
ChannelIds == {"pub1", "pub2", "priv_owned", "priv_other", "archived"}
SenderKinds == {"missing", "human", "agent", "service", "external_contact"}
ProviderKinds == {"preset", "unknown"}
BadgeLabels == {"none", "preset_short", "agent_fallback", "service", "external"}
MaxExtraChannels == 2

ComputeRenderMode(dOpen, dMounted, dMode) ==
  IF dOpen \/ dMounted THEN "unmounted" ELSE dMode

ComputeFrameMode(rMode) ==
  IF rMode = "unmounted" THEN "collapsed" ELSE rMode

TypeOK ==
  /\ viewport \in Viewports
  /\ drawerOpen \in BOOLEAN
  /\ drawerMounted \in BOOLEAN
  /\ quickOpen \in BOOLEAN
  /\ desktopSidebarMode \in DesktopModes
  /\ lastOpenMode \in OpenModes
  /\ renderMode \in RenderModes
  /\ frameSidebarMode \in DesktopModes
  /\ callerRole \in Roles
  /\ effectiveKind \in Kinds
  /\ selectedChannels \subseteq ChannelIds
  /\ adminMintActive \in BOOLEAN
  /\ guidedMintActive \in BOOLEAN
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
  /\ (renderMode = "unmounted") => (frameSidebarMode = "collapsed")
  /\ (renderMode # "unmounted") => (frameSidebarMode = renderMode)
  /\ (desktopSidebarMode \in OpenModes) => (lastOpenMode = desktopSidebarMode)

OnboardingPolicyAndEnrollmentBounds ==
  /\ (callerRole = "member") => (effectiveKind = "agent")
  /\ ~("priv_other" \in selectedChannels)
  /\ ~("archived" \in selectedChannels)
  /\ Cardinality(selectedChannels) <= MaxExtraChannels
  /\ ~(adminMintActive /\ guidedMintActive)

SenderBadgeProjectionBounds ==
  /\ ((senderKind = "human") \/ (senderKind = "missing")) => (~badgeVisible /\ badgeLabel = "none")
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
  /\ frameSidebarMode = "expanded"
  /\ callerRole = "member"
  /\ effectiveKind = "agent"
  /\ selectedChannels = {}
  /\ adminMintActive = FALSE
  /\ guidedMintActive = FALSE
  /\ senderKind = "missing"
  /\ senderProvider = "unknown"
  /\ badgeVisible = FALSE
  /\ badgeLabel = "none"

ChangeViewport ==
  \E nextVp \in Viewports :
    LET nextDrawer == IF nextVp = "desktop" THEN FALSE ELSE drawerOpen
        nextRender == ComputeRenderMode(nextDrawer, drawerMounted, desktopSidebarMode)
        nextFrame == ComputeFrameMode(nextRender)
    IN
      /\ viewport' = nextVp
      /\ drawerOpen' = nextDrawer
      /\ renderMode' = nextRender
      /\ frameSidebarMode' = nextFrame
      /\ UNCHANGED <<drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

SetMobileDrawer ==
  \E reqOpen \in BOOLEAN :
    LET nextOpen == IF viewport = "mobile" THEN reqOpen ELSE FALSE
        nextMounted == IF nextOpen THEN TRUE ELSE drawerMounted
        nextQuick == IF nextOpen THEN FALSE ELSE quickOpen
        nextRender == ComputeRenderMode(nextOpen, nextMounted, desktopSidebarMode)
        nextFrame == ComputeFrameMode(nextRender)
    IN
      /\ drawerOpen' = nextOpen
      /\ drawerMounted' = nextMounted
      /\ quickOpen' = nextQuick
      /\ renderMode' = nextRender
      /\ frameSidebarMode' = nextFrame
      /\ UNCHANGED <<viewport, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

FinishDrawerExit ==
  /\ ~drawerOpen
  /\ drawerMounted
  /\ drawerMounted' = FALSE
  /\ renderMode' = desktopSidebarMode
  /\ frameSidebarMode' = desktopSidebarMode
  /\ UNCHANGED <<viewport, drawerOpen, quickOpen, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleQuickSwitch ==
  LET nextQuick == ~quickOpen
      nextOpen == IF nextQuick THEN FALSE ELSE drawerOpen
      nextRender == ComputeRenderMode(nextOpen, drawerMounted, desktopSidebarMode)
      nextFrame == ComputeFrameMode(nextRender)
  IN
    /\ quickOpen' = nextQuick
    /\ drawerOpen' = nextOpen
    /\ renderMode' = nextRender
    /\ frameSidebarMode' = nextFrame
    /\ UNCHANGED <<viewport, drawerMounted, desktopSidebarMode, lastOpenMode, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

SetDesktopSidebarMode ==
  \E nextMode \in DesktopModes :
    LET nextLastOpen ==
          IF nextMode = "collapsed"
            THEN IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE desktopSidebarMode
            ELSE nextMode
        nextRender == ComputeRenderMode(drawerOpen, drawerMounted, nextMode)
        nextFrame == ComputeFrameMode(nextRender)
    IN
      /\ desktopSidebarMode' = nextMode
      /\ lastOpenMode' = nextLastOpen
      /\ renderMode' = nextRender
      /\ frameSidebarMode' = nextFrame
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleDesktopCollapse ==
  /\ viewport = "desktop"
  /\ LET nextMode ==
           IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE "collapsed"
         nextLastOpen ==
           IF desktopSidebarMode = "collapsed" THEN lastOpenMode ELSE desktopSidebarMode
         nextRender == ComputeRenderMode(drawerOpen, drawerMounted, nextMode)
         nextFrame == ComputeFrameMode(nextRender)
     IN
       /\ desktopSidebarMode' = nextMode
       /\ lastOpenMode' = nextLastOpen
       /\ renderMode' = nextRender
       /\ frameSidebarMode' = nextFrame
       /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

ToggleDesktopMinimize ==
  LET nextMode ==
        IF desktopSidebarMode = "minimized" THEN "expanded" ELSE "minimized"
      nextRender == ComputeRenderMode(drawerOpen, drawerMounted, nextMode)
      nextFrame == ComputeFrameMode(nextRender)
  IN
    /\ desktopSidebarMode' = nextMode
    /\ lastOpenMode' = nextMode
    /\ renderMode' = nextRender
    /\ frameSidebarMode' = nextFrame
    /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

SwitchCallerRole ==
  \E nextRole \in Roles :
    LET nextKind == IF nextRole = "member" THEN "agent" ELSE effectiveKind
    IN
      /\ callerRole' = nextRole
      /\ effectiveKind' = nextKind
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

RequestParticipantKind ==
  \E reqKind \in Kinds :
    LET resolvedKind == IF callerRole = "member" THEN "agent" ELSE reqKind
    IN
      /\ effectiveKind' = resolvedKind
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

SelectOnboardingPreset ==
  /\ effectiveKind' = IF callerRole = "member" THEN "agent" ELSE effectiveKind
  /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, selectedChannels, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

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
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, effectiveKind, adminMintActive, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

StartAdminMint ==
  /\ ~adminMintActive
  /\ ~guidedMintActive
  /\ adminMintActive' = TRUE
  /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, effectiveKind, selectedChannels, guidedMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

StartGuidedMint ==
  /\ ~guidedMintActive
  /\ ~adminMintActive
  /\ guidedMintActive' = TRUE
  /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, effectiveKind, selectedChannels, adminMintActive, senderKind, senderProvider, badgeVisible, badgeLabel>>

FinishSecretMint ==
  /\ (adminMintActive \/ guidedMintActive)
  /\ adminMintActive' = FALSE
  /\ guidedMintActive' = FALSE
  /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, effectiveKind, selectedChannels, senderKind, senderProvider, badgeVisible, badgeLabel>>

ProjectSenderBadge ==
  \E sk \in SenderKinds, sp \in ProviderKinds :
    LET normalizedProvider == IF sk = "agent" THEN sp ELSE "unknown"
        visible == (sk # "human") /\ (sk # "missing")
        label ==
          IF ~visible THEN "none"
          ELSE IF sk = "agent" THEN (IF normalizedProvider = "preset" THEN "preset_short" ELSE "agent_fallback")
          ELSE IF sk = "service" THEN "service"
          ELSE "external"
    IN
      /\ senderKind' = sk
      /\ senderProvider' = normalizedProvider
      /\ badgeVisible' = visible
      /\ badgeLabel' = label
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMode, lastOpenMode, renderMode, frameSidebarMode, callerRole, effectiveKind, selectedChannels, adminMintActive, guidedMintActive>>

Next ==
  \/ ChangeViewport
  \/ SetMobileDrawer
  \/ FinishDrawerExit
  \/ ToggleQuickSwitch
  \/ SetDesktopSidebarMode
  \/ ToggleDesktopCollapse
  \/ ToggleDesktopMinimize
  \/ SwitchCallerRole
  \/ RequestParticipantKind
  \/ SelectOnboardingPreset
  \/ ToggleExtraChannel
  \/ StartAdminMint
  \/ StartGuidedMint
  \/ FinishSecretMint
  \/ ProjectSenderBadge

Spec ==
  /\ Init
  /\ [][Next]_vars

====
