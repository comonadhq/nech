---- MODULE PageFrameRoute ----
EXTENDS Naturals

VARIABLES session, workspaces, place, frame, step, answer, calls

vars == <<session, workspaces, place, frame, step, answer, calls>>

Refusal(status) ==
  CASE status = "expired" -> "sign in"
    [] status = "hidden" -> "not found"
    [] OTHER -> "not available"

AnswerBefore ==
  CASE session = "none" -> "sign in"
    [] session = "offline" -> "not available"
    [] session = "live" /\ workspaces # "ok" -> Refusal(workspaces)
    [] session = "live" /\ workspaces = "ok" /\ place = "unknown" -> "not found"
    [] session = "live" /\ workspaces = "ok" /\ place = "known" /\ frame = "ok" -> "frame"
    [] OTHER -> Refusal(frame)

Init ==
  /\ session \in {"live", "none", "offline"}
  /\ workspaces \in {"ok", "expired", "offline"}
  /\ place \in {"known", "unknown"}
  /\ frame \in {"ok", "expired", "hidden", "offline"}
  /\ step = "session"
  /\ answer = "none"
  /\ calls = 0

ReadSession ==
  /\ step = "session"
  /\ answer' = CASE session = "none" -> "sign in" [] session = "offline" -> "not available" [] OTHER -> "none"
  /\ step' = IF session = "live" THEN "workspaces" ELSE "done"
  /\ UNCHANGED <<session, workspaces, place, frame, calls>>

FindWorkspace ==
  /\ step = "workspaces"
  /\ calls' = calls + 1
  /\ answer' = IF workspaces # "ok" THEN Refusal(workspaces) ELSE IF place = "unknown" THEN "not found" ELSE "none"
  /\ step' = IF workspaces = "ok" /\ place = "known" THEN "frame" ELSE "done"
  /\ UNCHANGED <<session, workspaces, place, frame>>

ReadFrame ==
  /\ step = "frame"
  /\ calls' = calls + 1
  /\ answer' = IF frame = "ok" THEN "frame" ELSE Refusal(frame)
  /\ step' = "done"
  /\ UNCHANGED <<session, workspaces, place, frame>>

Rest ==
  /\ step = "done"
  /\ UNCHANGED vars

Next == ReadSession \/ FindWorkspace \/ ReadFrame \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ step \in {"session", "workspaces", "frame", "done"}
  /\ answer \in {"none", "sign in", "not found", "not available", "frame"}
  /\ calls \in 0..5

TheAnswerIsTheSame == step = "done" => answer = AnswerBefore

TwoCallsAtMost == calls <= 2

NoCallWithoutASession == session # "live" => calls = 0
====
