---- MODULE IntegrationContracts ----
VARIABLES body, candidate, result
vars == <<body, candidate, result>>

Init ==
  /\ body \in {"blank", "unknown", "edited", "canonical"}
  /\ candidate = FALSE
  /\ result = "pending"

ReadFields ==
  /\ result = "pending"
  /\ candidate' = (body \in {"edited", "canonical"})
  /\ result' = IF body = "blank" THEN "unset"
               ELSE IF candidate' THEN "compare" ELSE "custom"
  /\ UNCHANGED body

Compare ==
  /\ result = "compare"
  /\ result' = IF body = "canonical" THEN "managed" ELSE "custom"
  /\ UNCHANGED <<body, candidate>>

Next == ReadFields \/ Compare \/ (result \in {"unset", "custom", "managed"} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars
ExactMatch == result = "managed" => body = "canonical"
KeepEdits == body \in {"edited", "unknown"} => result # "unset"
====
