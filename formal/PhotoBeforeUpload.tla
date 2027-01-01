---- MODULE PhotoBeforeUpload ----
EXTENDS Naturals

Files == {1, 2}
Forms == {"chat", "reply", "library", "link", "guest"}
Results == {"found", "unreadable", "none", "other"}
Sizes == {"small", "large", "over"}

VARIABLES form, result, size, current, replaced, pending, answer, sent
vars == <<form, result, size, current, replaced, pending, answer, sent>>

Init ==
  /\ form \in Forms
  /\ result \in [Files -> Results]
  /\ size \in [Files -> Sizes]
  /\ current = 1
  /\ replaced = FALSE
  /\ pending = {1}
  /\ answer = "waiting"
  /\ sent = "idle"

Replace ==
  /\ ~replaced /\ sent = "idle"
  /\ replaced' = TRUE
  /\ current' = 2
  /\ pending' = pending \cup {2}
  /\ answer' = "waiting"
  /\ UNCHANGED <<form, result, size, sent>>

Remove ==
  /\ current # 0 /\ sent = "idle"
  /\ current' = 0
  /\ answer' = "empty"
  /\ UNCHANGED <<form, result, size, replaced, pending, sent>>

Check(f) ==
  /\ f \in pending
  /\ pending' = pending \ {f}
  /\ answer' = IF f = current THEN result[f] ELSE answer
  /\ UNCHANGED <<form, result, size, current, replaced, sent>>

Send ==
  /\ sent = "idle" /\ current # 0
  /\ answer \in {"none", "other"}
  /\ size[current] # "over"
  /\ form # "guest" \/ size[current] = "small"
  /\ sent' = IF answer = "other" /\ form \in {"chat", "reply"}
             THEN "ordinary" ELSE "original"
  /\ UNCHANGED <<form, result, size, current, replaced, pending, answer>>

Read == \E f \in Files : Check(f)
Step == Replace \/ Remove \/ Read \/ Send
Next == Step \/ (pending = {} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Read)

CurrentResult ==
  IF current = 0 THEN answer = "empty"
  ELSE IF current \in pending THEN answer = "waiting"
  ELSE answer = result[current]
WaitForCheck == sent # "idle" => current \notin pending
NoRefusedUpload == sent # "idle" => result[current] \in {"none", "other"}
WithinLimit ==
  sent # "idle" => size[current] = "small" \/ (form # "guest" /\ size[current] = "large")
KeepOriginal == sent = "ordinary" => result[current] = "other" /\ form \in {"chat", "reply"}
Finish == <>[](pending = {})
====
