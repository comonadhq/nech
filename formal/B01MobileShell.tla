---- MODULE B01MobileShell ----

VARIABLES
  viewport,
  drawerOpen,
  quickOpen,
  desktopSidebarMounted,
  backdropCleared,
  lastEvent,
  drawerSide,
  edgeClass,
  mobileWidthBounded

vars == <<
  viewport,
  drawerOpen,
  quickOpen,
  desktopSidebarMounted,
  backdropCleared,
  lastEvent,
  drawerSide,
  edgeClass,
  mobileWidthBounded
>>

Viewports == {"desktop", "mobile"}
DrawerSides == {"left", "right", "top", "bottom"}
EdgeClasses == {"left-0", "right-0", "top-0", "bottom-0"}
Events == {
  "init",
  "viewport_mobile",
  "viewport_desktop",
  "drawer_open",
  "drawer_close",
  "quick_open",
  "quick_close",
  "route_changed",
  "nav_link_tapped",
  "channel_join_succeeded",
  "channel_join_failed"
}
CloseNavEvents == {"route_changed", "nav_link_tapped", "channel_join_succeeded"}

TypeOK ==
  /\ viewport \in Viewports
  /\ drawerOpen \in BOOLEAN
  /\ quickOpen \in BOOLEAN
  /\ desktopSidebarMounted \in BOOLEAN
  /\ backdropCleared \in BOOLEAN
  /\ lastEvent \in Events
  /\ drawerSide \in DrawerSides
  /\ edgeClass \in EdgeClasses
  /\ mobileWidthBounded \in BOOLEAN

DesktopDrawerAndExclusionBounds ==
  /\ (viewport = "desktop") => ~drawerOpen
  /\ (viewport = "desktop") => backdropCleared
  /\ ~(drawerOpen /\ quickOpen)

NavigationAndLandmarkBounds ==
  /\ desktopSidebarMounted = ~drawerOpen
  /\ (lastEvent \in CloseNavEvents) => ~drawerOpen

DrawerEdgeAndMobileWidthBounds ==
  /\ (drawerSide = "left") => (edgeClass = "left-0")
  /\ (drawerSide = "right") => (edgeClass = "right-0")
  /\ (drawerSide = "top") => (edgeClass = "top-0")
  /\ (drawerSide = "bottom") => (edgeClass = "bottom-0")
  /\ mobileWidthBounded

Init ==
  /\ viewport = "desktop"
  /\ drawerOpen = FALSE
  /\ quickOpen = FALSE
  /\ desktopSidebarMounted = TRUE
  /\ backdropCleared = TRUE
  /\ lastEvent = "init"
  /\ drawerSide = "left"
  /\ edgeClass = "left-0"
  /\ mobileWidthBounded = TRUE

ApplyViewportChange ==
  \E nextVp \in Viewports :
    LET vpDrawer == IF nextVp = "desktop" THEN FALSE ELSE drawerOpen
        vpBackdrop == IF nextVp = "desktop" THEN TRUE ELSE ~vpDrawer
        vpSidebar == ~vpDrawer
    IN
      /\ viewport' = nextVp
      /\ drawerOpen' = vpDrawer
      /\ quickOpen' = quickOpen
      /\ desktopSidebarMounted' = vpSidebar
      /\ backdropCleared' = vpBackdrop
      /\ lastEvent' = IF nextVp = "desktop" THEN "viewport_desktop" ELSE "viewport_mobile"
      /\ UNCHANGED <<drawerSide, edgeClass, mobileWidthBounded>>

ApplyDrawerAction ==
  \E nextReq \in BOOLEAN :
    LET drDrawer == IF viewport = "mobile" THEN nextReq ELSE FALSE
        drQuick == IF drDrawer THEN FALSE ELSE quickOpen
        drSidebar == ~drDrawer
        drBackdrop == ~drDrawer
    IN
      /\ drawerOpen' = drDrawer
      /\ quickOpen' = drQuick
      /\ desktopSidebarMounted' = drSidebar
      /\ backdropCleared' = drBackdrop
      /\ lastEvent' = IF nextReq THEN "drawer_open" ELSE "drawer_close"
      /\ UNCHANGED <<viewport, drawerSide, edgeClass, mobileWidthBounded>>

ApplyQuickSwitchAction ==
  \E nextReq \in BOOLEAN :
    LET qsQuick == nextReq
        qsDrawer == IF qsQuick THEN FALSE ELSE drawerOpen
        qsSidebar == ~qsDrawer
        qsBackdrop == ~qsDrawer
    IN
      /\ quickOpen' = qsQuick
      /\ drawerOpen' = qsDrawer
      /\ desktopSidebarMounted' = qsSidebar
      /\ backdropCleared' = qsBackdrop
      /\ lastEvent' = IF nextReq THEN "quick_open" ELSE "quick_close"
      /\ UNCHANGED <<viewport, drawerSide, edgeClass, mobileWidthBounded>>

ApplyNavigationEvent ==
  \E ev \in {"route_changed", "nav_link_tapped", "channel_join_succeeded", "channel_join_failed"} :
    LET navDrawer == IF ev \in CloseNavEvents THEN FALSE ELSE drawerOpen
        navSidebar == ~navDrawer
        navBackdrop == ~navDrawer
    IN
      /\ drawerOpen' = navDrawer
      /\ desktopSidebarMounted' = navSidebar
      /\ backdropCleared' = navBackdrop
      /\ lastEvent' = ev
      /\ UNCHANGED <<viewport, quickOpen, drawerSide, edgeClass, mobileWidthBounded>>

ResolveDrawerSurface ==
  \E side \in DrawerSides :
    LET resolvedEdge ==
          CASE side = "left" -> "left-0"
            [] side = "right" -> "right-0"
            [] side = "top" -> "top-0"
            [] OTHER -> "bottom-0"
        boundedWidth == TRUE
    IN
      /\ drawerSide' = side
      /\ edgeClass' = resolvedEdge
      /\ mobileWidthBounded' = boundedWidth
      /\ UNCHANGED <<viewport, drawerOpen, quickOpen, desktopSidebarMounted, backdropCleared, lastEvent>>

Next ==
  \/ ApplyViewportChange
  \/ ApplyDrawerAction
  \/ ApplyQuickSwitchAction
  \/ ApplyNavigationEvent
  \/ ResolveDrawerSurface

Spec ==
  /\ Init
  /\ [][Next]_vars

====
