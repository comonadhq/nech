---- MODULE AiPaneIntegrations ----
VARIABLES member, privateChannel, active, shown, setup
vars == <<member, privateChannel, active, shown, setup>>

Init ==
  /\ member \in BOOLEAN
  /\ privateChannel \in BOOLEAN
  /\ active \in BOOLEAN
  /\ shown = FALSE
  /\ setup = FALSE

Choose ==
  /\ shown' = (member \/ ~privateChannel)
  /\ setup' = (member /\ active)
  /\ UNCHANGED <<member, privateChannel, active>>

Spec == Init /\ [][Choose]_vars
PrivateHidden == privateChannel /\ ~member => ~shown
SharedSetup == setup => (member /\ active)
====
