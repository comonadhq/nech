---- MODULE ChannelSync ----
EXTENDS Naturals

VARIABLES sender, mode, external, state, approved, live, sentLive
config == <<sender,mode,external>>
vars == <<config,state,approved,live,sentLive>>

Init ==
  /\ sender \in {"human","AI","inbound"}
  /\ mode \in {"hold","skip","auto"}
  /\ external \in BOOLEAN
  /\ state = "draft"
  /\ live = TRUE
  /\ approved = FALSE
  /\ sentLive = FALSE

Post ==
  /\ state = "draft"
  /\ state' = IF ~external \/ sender = "inbound" \/ (sender = "AI" /\ mode = "skip")
              THEN "internal"
              ELSE IF sender = "AI" /\ mode = "hold" THEN "waiting" ELSE "pending"
  /\ UNCHANGED <<config,approved,live,sentLive>>
Decide ==
  /\ state = "waiting"
  /\ \/ /\ live
        /\ state' = "pending"
        /\ approved' = TRUE
     \/ /\ state' = "skipped"
        /\ approved' = FALSE
  /\ UNCHANGED <<config,live,sentLive>>
Lease ==
  /\ state = "pending"
  /\ state' = "leased"
  /\ UNCHANGED <<config,live,approved,sentLive>>
Remove ==
  /\ live
  /\ live' = FALSE
  /\ UNCHANGED <<config,state,approved,sentLive>>
Finish ==
  /\ state = "leased"
  /\ state' \in IF live THEN {"sent","pending","dead"} ELSE {"dead"}
  /\ sentLive' = (state' = "sent" /\ live)
  /\ UNCHANGED <<config,approved,live>>
Next == Post \/ Decide \/ Lease \/ Remove \/ Finish \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

Internal == ~external => state \in {"draft","internal"}
NoEcho == sender = "inbound" => state \in {"draft","internal"}
HumanApproval == (sender = "AI" /\ mode = "hold" /\ state \in {"pending","leased","sent"}) => approved
LiveAtSend == state = "sent" => sentLive
====
