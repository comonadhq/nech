---- MODULE PhotoLocation ----
EXTENDS Naturals

Readers == {"memory", "file"}
Pages == {1, 2}
Budget == 3
Kinds == {"plain", "found", "unreadable"}
Routes == {"REST", "tRPC", "multipart", "MCP", "link", "direct"}

VARIABLES kind, link, cost, route, page, seen, spent, result, answer, stored

vars == <<kind, link, cost, route, page, seen, spent, result, answer, stored>>

Init ==
  /\ kind \in [Pages -> Kinds]
  /\ link \in [Pages -> 0..2]
  /\ cost \in [Pages -> 1..2]
  /\ route \in Routes
  /\ page = [r \in Readers |-> 1]
  /\ seen = [r \in Readers |-> {}]
  /\ spent = [r \in Readers |-> 0]
  /\ result = [r \in Readers |-> "pending"]
  /\ answer = "pending"
  /\ stored = "absent"

Read(r) ==
  /\ result[r] = "pending"
  /\ LET p == page[r]
         stop == p \in seen[r] \/ spent[r] + cost[p] > Budget
         outcome == IF stop THEN "unreadable"
                    ELSE IF kind[p] # "plain" THEN kind[p]
                    ELSE IF link[p] = 0 THEN "none" ELSE "pending"
     IN /\ spent' = [spent EXCEPT ![r] = IF stop THEN @ ELSE @ + cost[p]]
        /\ seen' = [seen EXCEPT ![r] = @ \cup {p}]
        /\ page' = [page EXCEPT ![r] = IF outcome = "pending" THEN link[p] ELSE p]
        /\ result' = [result EXCEPT ![r] = outcome]
  /\ UNCHANGED <<kind, link, cost, route, answer, stored>>

Publish ==
  /\ answer = "pending"
  /\ result["memory"] # "pending"
  /\ answer' = result["memory"]
  /\ stored' = IF result["memory"] = "none" THEN "original" ELSE "absent"
  /\ UNCHANGED <<kind, link, cost, route, page, seen, spent, result>>

Finished == answer # "pending" /\ result["file"] # "pending"
Step == Publish \/ \E r \in Readers : Read(r)
Next == Step \/ (Finished /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Step)

Expected ==
  IF kind[1] # "plain" THEN kind[1]
  ELSE IF link[1] = 0 THEN "none"
  ELSE IF link[1] = 1 \/ cost[1] + cost[2] > Budget THEN "unreadable"
  ELSE IF kind[2] # "plain" THEN kind[2]
  ELSE IF link[2] = 0 THEN "none" ELSE "unreadable"

WithinBudget == \A r \in Readers : spent[r] <= Budget

SameAnswer ==
  \A r \in Readers : result[r] \in {"pending", Expected}

RefusalReason ==
  answer # "pending" => answer = Expected

NoEarlyWrite ==
  stored # "absent" => result["memory"] = "none"

KeepOriginal ==
  (answer = "none") <=> (stored = "original")

BothFinish == <>Finished
====
