---- MODULE DrawOnce ----
EXTENDS Integers

VARIABLES width, thread, step, area, place, threadPlace, drawings

vars == <<width, thread, step, area, place, threadPlace, drawings>>

Init ==
  /\ width \in {"desktop", "phone"}
  /\ thread \in {"open", "closed"}
  /\ step = "server"
  /\ area = "none"
  /\ place = "none"
  /\ threadPlace = "none"
  /\ drawings = 0

ServerDraws ==
  /\ step = "server"
  /\ step' = "load"
  /\ area' = "part of the UI SDK"
  /\ place' = "panel"
  /\ threadPlace' = IF thread = "open" THEN "beside" ELSE "none"
  /\ drawings' = 1
  /\ UNCHANGED <<width, thread>>

BrowserLoads ==
  /\ step = "load"
  /\ step' = "width"
  /\ area' = "part of the UI SDK"
  /\ drawings' = IF area' = area THEN drawings ELSE drawings + 1
  /\ UNCHANGED <<width, thread, place, threadPlace>>

BrowserReadsTheWidth ==
  /\ step = "width"
  /\ step' = "done"
  /\ place' = "panel"
  /\ threadPlace' = IF thread = "closed" THEN "none"
                    ELSE IF width = "phone" THEN "over" ELSE "beside"
  /\ drawings' = IF place' = place THEN drawings ELSE drawings + 1
  /\ UNCHANGED <<width, thread, area>>

Rest ==
  /\ step = "done"
  /\ UNCHANGED vars

Next == ServerDraws \/ BrowserLoads \/ BrowserReadsTheWidth \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"server", "load", "width", "done"}
  /\ drawings \in 0..3

EachMessageIsDrawnOnce == step # "server" => drawings = 1

TheThreadHasThePlaceOfItsWidth ==
  (step = "done" /\ thread = "open") => threadPlace = (IF width = "phone" THEN "over" ELSE "beside")

AClosedThreadHasNoPlace == thread = "closed" => threadPlace = "none"
====
