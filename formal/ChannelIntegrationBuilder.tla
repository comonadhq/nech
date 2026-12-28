---- MODULE ChannelIntegrationBuilder ----
VARIABLES editable, ready, event, draft, published
vars == <<editable, ready, event, draft, published>>

Init ==
  /\ editable \in BOOLEAN
  /\ ready \in BOOLEAN
  /\ event = "start"
  /\ draft = "custom"
  /\ published = "custom"

Choose ==
  /\ event = "start"
  /\ event' = "choose"
  /\ draft' = draft
  /\ UNCHANGED <<editable, ready, published>>

Load ==
  /\ event = "choose"
  /\ editable /\ ready
  /\ event' = "load"
  /\ draft' = "rules"
  /\ UNCHANGED <<editable, ready, published>>

Publish ==
  /\ event = "load"
  /\ event' = "publish"
  /\ published' = draft
  /\ UNCHANGED <<editable, ready, draft>>

Next == Choose \/ Load \/ Publish \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
ExplicitLoad == draft = "rules" => (editable /\ ready /\ event \in {"load", "publish"})
ExplicitPublish == published = "rules" => event = "publish"
====
