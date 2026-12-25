---- MODULE AppThemeAndNavigation ----

VARIABLES choice, stored, device, shown, page, target, defaultShown

vars == << choice, stored, device, shown, page, target, defaultShown >>

Schemes == {"light", "dark"}
Choices == Schemes \cup {"system"}
Pages == {"agents", "communications", "requests"}

Resolve(c, d) == IF c = "system" THEN d ELSE c

TypeOK ==
  /\ choice \in Choices
  /\ stored \in Choices
  /\ device \in Schemes
  /\ shown \in Schemes
  /\ page \in Pages
  /\ target \in Pages
  /\ defaultShown \in BOOLEAN

ThemeFollowsChoice == shown = Resolve(choice, device)

ClickWins == page = target

Init ==
  /\ choice = "system"
  /\ stored = "system"
  /\ device \in Schemes
  /\ shown = device
  /\ page = "agents"
  /\ target = "agents"
  /\ defaultShown = FALSE

ChooseTheme(c) ==
  /\ choice' = c
  /\ stored' = c
  /\ shown' = Resolve(c, device)
  /\ UNCHANGED << device, page, target, defaultShown >>

ChangeDevice(d) ==
  /\ device' = d
  /\ shown' = Resolve(choice, d)
  /\ UNCHANGED << choice, stored, page, target, defaultShown >>

Reload ==
  /\ choice' = stored
  /\ shown' = Resolve(stored, device)
  /\ defaultShown' = FALSE
  /\ UNCHANGED << stored, device, page, target >>

OpenPage(p) ==
  /\ page' = p
  /\ target' = p
  /\ UNCHANGED << choice, stored, device, shown, defaultShown >>

ShowDefaultItem ==
  /\ ~defaultShown
  /\ defaultShown' = TRUE
  /\ page' = page
  /\ UNCHANGED << choice, stored, device, shown, target >>

Next ==
  \/ \E c \in Choices : ChooseTheme(c)
  \/ \E d \in Schemes : ChangeDevice(d)
  \/ Reload
  \/ \E p \in Pages : OpenPage(p)
  \/ ShowDefaultItem

Spec == Init /\ [][Next]_vars
====
