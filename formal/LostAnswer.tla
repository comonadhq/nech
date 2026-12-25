---- MODULE LostAnswer ----
EXTENDS Naturals

VARIABLES hasKey, saved, text, step, sends

vars == <<hasKey, saved, text, step, sends>>

Init ==
  /\ hasKey \in BOOLEAN
  /\ saved = 0
  /\ text = "none"
  /\ step = "send"
  /\ sends = 0

RefuseDuringRelease ==
  /\ step = "send"
  /\ sends < 2
  /\ sends' = sends + 1
  /\ text' = "did not start"
  /\ step' = "answered"
  /\ UNCHANGED <<hasKey, saved>>

SaveAndAnswer ==
  /\ step = "send"
  /\ sends < 2
  /\ sends' = sends + 1
  /\ saved' = IF hasKey /\ saved > 0 THEN saved ELSE saved + 1
  /\ text' = "done"
  /\ step' = "answered"
  /\ UNCHANGED hasKey

SaveAndLoseAnswer ==
  /\ step = "send"
  /\ sends < 2
  /\ sends' = sends + 1
  /\ saved' = IF hasKey /\ saved > 0 THEN saved ELSE saved + 1
  /\ text' = "unknown"
  /\ step' = "answered"
  /\ UNCHANGED hasKey

FailBeforeSave ==
  /\ step = "send"
  /\ sends < 2
  /\ sends' = sends + 1
  /\ text' = "failed"
  /\ step' = "answered"
  /\ UNCHANGED <<hasKey, saved>>

FollowTheText ==
  /\ step = "answered"
  /\ step' = CASE text \in {"done", "failed"} -> "end"
               [] text = "did not start" -> "send"
               [] text = "unknown" /\ hasKey -> "send"
               [] OTHER -> "look"
  /\ UNCHANGED <<hasKey, saved, text, sends>>

LookFirst ==
  /\ step = "look"
  /\ step' = IF saved > 0 THEN "end" ELSE "send"
  /\ UNCHANGED <<hasKey, saved, text, sends>>

Rest ==
  /\ step = "end" \/ (step = "send" /\ sends = 2)
  /\ UNCHANGED vars

Next ==
  \/ RefuseDuringRelease
  \/ SaveAndAnswer
  \/ SaveAndLoseAnswer
  \/ FailBeforeSave
  \/ FollowTheText
  \/ LookFirst
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ hasKey \in BOOLEAN
  /\ saved \in 0..2
  /\ text \in {"none", "did not start", "done", "failed", "unknown"}
  /\ step \in {"send", "answered", "look", "end"}
  /\ sends \in 0..2

TheChangeIsThereOneTimeAtMost == saved <= 1

DoneMeansSaved == text = "done" => saved > 0

AFirstRefusalSavedNothing == text \in {"did not start", "failed"} /\ sends = 1 => saved = 0
====
