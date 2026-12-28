---- MODULE McpImages ----
EXTENDS Naturals
VARIABLES requested, redacted, checks, result, stage
vars == <<requested, redacted, checks, result, stage>>

Init ==
  /\ requested \in BOOLEAN
  /\ redacted \in BOOLEAN
  /\ checks = 0
  /\ result = "pending"
  /\ stage = "prepare"

Upload ==
  /\ stage = "prepare"
  /\ stage' = IF requested /\ redacted THEN "scan" ELSE "omit"
  /\ UNCHANGED <<requested, redacted, checks, result>>

Check ==
  /\ stage = "scan"
  /\ checks' = checks + 1
  /\ result' \in {"pending", "failed", "clean elsewhere", "clean here"}
  /\ stage' = IF result' = "clean here" THEN "attach"
              ELSE IF result' = "failed" \/ checks' = 6 THEN "omit" ELSE "scan"
  /\ UNCHANGED <<requested, redacted>>

Next == Upload \/ Check \/ (stage \in {"attach", "omit"} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

AuthorizedUpload == stage \in {"scan", "attach"} => (requested /\ redacted)
ExactVersion == stage = "attach" => result = "clean here"
BoundedChecks == checks <= 6
====
