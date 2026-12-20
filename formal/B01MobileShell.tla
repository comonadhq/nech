---- MODULE B01MobileShell ----

VARIABLES
  viewport,
  drawerOpen,
  drawerMounted,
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
  drawerMounted,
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
  "drawer_exited",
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
  /\ drawerMounted \in BOOLEAN
  /\ quickOpen \in BOOLEAN
  /\ desktopSidebarMounted \in BOOLEAN
  /\ backdropCleared \in BOOLEAN
  /\ lastEvent \in Events
  /\ drawerSide \in DrawerSides
  /\ edgeClass \in EdgeClasses
  /\ mobileWidthBounded \in BOOLEAN

DesktopDrawerAndExclusionBounds ==
  /\ (viewport = "desktop") => ~drawerOpen
  /\ (~drawerOpen /\ ~drawerMounted) => backdropCleared
  /\ ~(drawerOpen /\ quickOpen)

NavigationAndLandmarkBounds ==
  /\ desktopSidebarMounted = (~drawerOpen /\ ~drawerMounted)
  /\ drawerOpen => drawerMounted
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
  /\ drawerMounted = FALSE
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
        vpMounted == drawerMounted
        vpBackdrop == ~vpMounted
        vpSidebar == (~vpDrawer /\ ~vpMounted)
    IN
      /\ viewport' = nextVp
      /\ drawerOpen' = vpDrawer
      /\ drawerMounted' = vpMounted
      /\ quickOpen' = quickOpen
      /\ desktopSidebarMounted' = vpSidebar
      /\ backdropCleared' = vpBackdrop
      /\ lastEvent' = IF nextVp = "desktop" THEN "viewport_desktop" ELSE "viewport_mobile"
      /\ UNCHANGED <<drawerSide, edgeClass, mobileWidthBounded>>

ApplyDrawerAction ==
  \E nextReq \in BOOLEAN :
    LET drDrawer == IF viewport = "mobile" THEN nextReq ELSE FALSE
        drMounted == IF drDrawer THEN TRUE ELSE drawerMounted
        drQuick == IF drDrawer THEN FALSE ELSE quickOpen
        drSidebar == (~drDrawer /\ ~drMounted)
        drBackdrop == ~drMounted
    IN
      /\ drawerOpen' = drDrawer
      /\ drawerMounted' = drMounted
      /\ quickOpen' = drQuick
      /\ desktopSidebarMounted' = drSidebar
      /\ backdropCleared' = drBackdrop
      /\ lastEvent' = IF nextReq THEN "drawer_open" ELSE "drawer_close"
      /\ UNCHANGED <<viewport, drawerSide, edgeClass, mobileWidthBounded>>

ApplyQuickSwitchAction ==
  \E nextReq \in BOOLEAN :
    LET qsQuick == nextReq
        qsDrawer == IF qsQuick THEN FALSE ELSE drawerOpen
        qsMounted == drawerMounted
        qsSidebar == (~qsDrawer /\ ~qsMounted)
        qsBackdrop == ~qsMounted
    IN
      /\ quickOpen' = qsQuick
      /\ drawerOpen' = qsDrawer
      /\ drawerMounted' = qsMounted
      /\ desktopSidebarMounted' = qsSidebar
      /\ backdropCleared' = qsBackdrop
      /\ lastEvent' = IF nextReq THEN "quick_open" ELSE "quick_close"
      /\ UNCHANGED <<viewport, drawerSide, edgeClass, mobileWidthBounded>>

ApplyNavigationEvent ==
  \E ev \in {"route_changed", "nav_link_tapped", "channel_join_succeeded", "channel_join_failed"} :
    LET navDrawer == IF ev \in CloseNavEvents THEN FALSE ELSE drawerOpen
        navMounted == drawerMounted
        navSidebar == (~navDrawer /\ ~navMounted)
        navBackdrop == ~navMounted
    IN
      /\ drawerOpen' = navDrawer
      /\ drawerMounted' = navMounted
      /\ desktopSidebarMounted' = navSidebar
      /\ backdropCleared' = navBackdrop
      /\ lastEvent' = ev
      /\ UNCHANGED <<viewport, quickOpen, drawerSide, edgeClass, mobileWidthBounded>>

FinishDrawerExit ==
  /\ ~drawerOpen
  /\ drawerMounted
  /\ drawerMounted' = FALSE
  /\ desktopSidebarMounted' = TRUE
  /\ backdropCleared' = TRUE
  /\ lastEvent' = "drawer_exited"
  /\ UNCHANGED <<viewport, drawerOpen, quickOpen, drawerSide, edgeClass, mobileWidthBounded>>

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
      /\ UNCHANGED <<viewport, drawerOpen, drawerMounted, quickOpen, desktopSidebarMounted, backdropCleared, lastEvent>>

Next ==
  \/ ApplyViewportChange
  \/ ApplyDrawerAction
  \/ ApplyQuickSwitchAction
  \/ ApplyNavigationEvent
  \/ FinishDrawerExit
  \/ ResolveDrawerSurface

Spec ==
  /\ Init
  /\ [][Next]_vars

====
