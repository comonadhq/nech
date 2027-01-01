---- MODULE ListsBesideFrame ----
VARIABLES workspace, frameStatus, listStatus, step, frame, lists, answer

world == <<workspace, frameStatus, listStatus>>
vars == <<world, step, frame, lists, answer>>

Refusal(status) ==
  CASE status = "expired" -> "sign in"
    [] status = "hidden" -> "not found"
    [] OTHER -> "not available"

AnswerBefore ==
  CASE workspace = "unknown" -> "not found"
    [] workspace = "known" /\ frameStatus # "ok" -> Refusal(frameStatus)
    [] workspace = "known" /\ frameStatus = "ok" /\ listStatus = "ok" -> "page with lists"
    [] OTHER -> "page without lists"

Init ==
  /\ workspace \in {"known", "unknown"}
  /\ frameStatus \in {"ok", "expired", "hidden", "offline"}
  /\ listStatus \in {"ok", "offline"}
  /\ step = "find"
  /\ frame = "idle"
  /\ lists = "idle"
  /\ answer = "none"

FindWorkspace ==
  /\ step = "find"
  /\ step' = IF workspace = "known" THEN "read" ELSE "done"
  /\ answer' = IF workspace = "known" THEN "none" ELSE "not found"
  /\ UNCHANGED <<world, frame, lists>>

AskFrame ==
  /\ step = "read"
  /\ frame = "idle"
  /\ frame' = "asked"
  /\ UNCHANGED <<world, step, lists, answer>>

AskLists ==
  /\ step = "read"
  /\ lists = "idle"
  /\ lists' = "asked"
  /\ UNCHANGED <<world, step, frame, answer>>

AnswerFrame ==
  /\ frame = "asked"
  /\ frame' = "answered"
  /\ UNCHANGED <<world, step, lists, answer>>

AnswerLists ==
  /\ lists = "asked"
  /\ lists' = "answered"
  /\ UNCHANGED <<world, step, frame, answer>>

ShowLayout ==
  /\ step = "read"
  /\ frame = "answered"
  /\ frameStatus = "ok" => lists = "answered"
  /\ answer' = IF frameStatus # "ok" THEN Refusal(frameStatus) ELSE IF listStatus = "ok" THEN "page with lists" ELSE "page without lists"
  /\ step' = "done"
  /\ UNCHANGED <<world, frame, lists>>

Rest ==
  /\ step = "done"
  /\ UNCHANGED vars

Next ==
  \/ FindWorkspace
  \/ AskFrame
  \/ AskLists
  \/ AnswerFrame
  \/ AnswerLists
  \/ ShowLayout
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"find", "read", "done"}
  /\ frame \in {"idle", "asked", "answered"}
  /\ lists \in {"idle", "asked", "answered"}
  /\ answer \in {"none", "sign in", "not found", "not available", "page with lists", "page without lists"}

TheAnswerIsTheSame == step = "done" => answer = AnswerBefore

NoListWaitsForTheFrame == step = "read" /\ lists = "idle" => ENABLED AskLists

ARefusalWaitsForNoList ==
  step = "read" /\ frame = "answered" /\ frameStatus # "ok" => ENABLED ShowLayout

NoReadWithoutAWorkspace == frame # "idle" \/ lists # "idle" => workspace = "known"
====
