---- MODULE PageBesideLayout ----
EXTENDS Naturals

VARIABLES session, workspaces, place, layoutFrame, pageFrame, step, layout, page, answer, calls, messages, sidebarSaw, feedSaw

world == <<session, workspaces, place, layoutFrame, pageFrame>>
vars == <<world, step, layout, page, answer, calls, messages, sidebarSaw, feedSaw>>

Refusal(status) ==
  CASE status = "expired" -> "sign in"
    [] status = "hidden" -> "not found"
    [] OTHER -> "not available"

AnswerBefore ==
  CASE session = "none" -> "sign in"
    [] session = "offline" -> "not available"
    [] session = "live" /\ workspaces # "ok" -> Refusal(workspaces)
    [] session = "live" /\ workspaces = "ok" /\ place = "unknown" -> "not found"
    [] session = "live" /\ workspaces = "ok" /\ place = "known" /\ layoutFrame # "ok" -> Refusal(layoutFrame)
    [] session = "live" /\ workspaces = "ok" /\ place = "known" /\ layoutFrame = "ok" /\ pageFrame # "ok" -> Refusal(pageFrame)
    [] OTHER -> "page"

Init ==
  /\ session \in {"live", "none", "offline"}
  /\ workspaces \in {"ok", "expired", "offline"}
  /\ place \in {"known", "unknown"}
  /\ layoutFrame \in {"ok", "expired", "hidden", "offline"}
  /\ pageFrame \in {"ok", "expired", "hidden", "offline"}
  /\ step = "session"
  /\ layout = "idle"
  /\ page = "idle"
  /\ answer = "none"
  /\ calls = 0
  /\ messages = 0
  /\ sidebarSaw = 0
  /\ feedSaw = 0

ReadSession ==
  /\ step = "session"
  /\ answer' = CASE session = "none" -> "sign in" [] session = "offline" -> "not available" [] OTHER -> "none"
  /\ step' = IF session = "live" THEN "workspaces" ELSE "done"
  /\ UNCHANGED <<world, layout, page, calls, messages, sidebarSaw, feedSaw>>

FindWorkspace ==
  /\ step = "workspaces"
  /\ calls' = calls + 1
  /\ answer' = IF workspaces # "ok" THEN Refusal(workspaces) ELSE IF place = "unknown" THEN "not found" ELSE "none"
  /\ step' = IF workspaces = "ok" /\ place = "known" THEN "frames" ELSE "done"
  /\ UNCHANGED <<world, layout, page, messages, sidebarSaw, feedSaw>>

AskLayout ==
  /\ step = "frames"
  /\ layout = "idle"
  /\ layout' = "asked"
  /\ calls' = calls + 1
  /\ UNCHANGED <<world, step, page, answer, messages, sidebarSaw, feedSaw>>

AnswerLayout ==
  /\ layout = "asked"
  /\ layout' = "answered"
  /\ calls' = IF layoutFrame = "ok" THEN calls + 2 ELSE calls
  /\ sidebarSaw' = messages
  /\ UNCHANGED <<world, step, page, answer, messages, feedSaw>>

AskPage ==
  /\ step = "frames"
  /\ page = "idle"
  /\ page' = "asked"
  /\ calls' = calls + 1
  /\ UNCHANGED <<world, step, layout, answer, messages, sidebarSaw, feedSaw>>

AnswerPage ==
  /\ page = "asked"
  /\ page' = "answered"
  /\ feedSaw' = messages
  /\ UNCHANGED <<world, step, layout, answer, calls, messages, sidebarSaw>>

ShowPage ==
  /\ step = "frames"
  /\ layout = "answered"
  /\ layoutFrame = "ok" => page = "answered"
  /\ answer' = IF layoutFrame # "ok" THEN Refusal(layoutFrame) ELSE IF pageFrame # "ok" THEN Refusal(pageFrame) ELSE "page"
  /\ step' = IF layoutFrame = "ok" /\ pageFrame = "ok" THEN "shown" ELSE "done"
  /\ UNCHANGED <<world, layout, page, calls, messages, sidebarSaw, feedSaw>>

NewMessage ==
  /\ step \in {"frames", "shown"}
  /\ messages < 2
  /\ messages' = messages + 1
  /\ UNCHANGED <<world, step, layout, page, answer, calls, sidebarSaw, feedSaw>>

ReadFeedAgain ==
  /\ step = "shown"
  /\ step' = "open"
  /\ feedSaw' = messages
  /\ UNCHANGED <<world, layout, page, answer, calls, messages, sidebarSaw>>

Rest ==
  /\ step \in {"done", "open"}
  /\ UNCHANGED vars

Next ==
  \/ ReadSession
  \/ FindWorkspace
  \/ AskLayout
  \/ AnswerLayout
  \/ AskPage
  \/ AnswerPage
  \/ ShowPage
  \/ NewMessage
  \/ ReadFeedAgain
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"session", "workspaces", "frames", "shown", "open", "done"}
  /\ layout \in {"idle", "asked", "answered"}
  /\ page \in {"idle", "asked", "answered"}
  /\ answer \in {"none", "sign in", "not found", "not available", "page"}
  /\ calls \in 0..9
  /\ messages \in 0..2

TheAnswerIsTheSame == step \in {"shown", "open", "done"} => answer = AnswerBefore

ThePageNeverWaitsForTheLayout == step = "frames" /\ page = "idle" => ENABLED AskPage

ARefusalOfTheLayoutComesAtOnce ==
  step = "frames" /\ layout = "answered" /\ layoutFrame # "ok" => ENABLED ShowPage

FiveCallsAtMost == calls <= 5

NoFrameWithoutAWorkspace ==
  layout # "idle" \/ page # "idle" => session = "live" /\ workspaces = "ok" /\ place = "known"

TheFeedCatchesUp == step = "open" => feedSaw >= sidebarSaw
====
