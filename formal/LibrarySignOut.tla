---- MODULE LibrarySignOut ----
EXTENDS Naturals

Spaces == {1, 2}
Quiet == {"empty", "chat", "arrived"}
Active == {"running", "retry"}
Uncertain == {"lost", "retry", "lostAccess"}
Drafts == {"text", "selected", "refused", "stopped", "busy"}
Forms == Quiet \cup Active \cup Uncertain \cup Drafts

VARIABLES form, step, shown, confirmed
vars == <<form, step, shown, confirmed>>

Notice(s) ==
  CASE s \in Quiet -> "none"
    [] s = "text" -> "text"
    [] s \in Uncertain -> "possible"
    [] s = "running" -> "uploading"
    [] OTHER -> "file"
List(f) == [w \in Spaces |-> Notice(f[w])]
HasDraft(f) == \E w \in Spaces : List(f)[w] # "none"
Empty == [w \in Spaces |-> "none"]
Blank == [w \in Spaces |-> "empty"]

Init ==
  /\ form = Blank /\ step = "edit"
  /\ shown = Empty /\ confirmed = FALSE

Update(w, s) ==
  /\ w \in Spaces /\ s \in Forms
  /\ IF form[w] \in Active
     THEN /\ step # "gone"
          /\ s \in {"arrived", "refused", "lost", "lostAccess", "stopped", "busy", "running"}
     ELSE /\ step = "edit"
          /\ IF form[w] = "lost" THEN s \in {"empty", "text", "retry"}
             ELSE s \in {"empty", "chat", "text", "selected", "running"}
  /\ form' = [form EXCEPT ![w] = s]
  /\ shown' = IF step = "ask" THEN List(form') ELSE Empty
  /\ UNCHANGED <<step, confirmed>>

SignOut ==
  /\ step = "edit"
  /\ step' = IF HasDraft(form) THEN "ask" ELSE "leaving"
  /\ shown' = List(form)
  /\ UNCHANGED <<form, confirmed>>

Stay ==
  /\ step = "ask"
  /\ step' = "edit" /\ shown' = Empty
  /\ UNCHANGED <<form, confirmed>>

Confirm ==
  /\ step = "ask"
  /\ step' = "leaving" /\ shown' = Empty /\ confirmed' = TRUE
  /\ UNCHANGED form

Finish ==
  /\ step = "leaving"
  /\ step' \in {"gone", "edit"}
  /\ form' = IF step' = "gone" THEN Blank ELSE form
  /\ confirmed' = FALSE
  /\ UNCHANGED shown

Next == (\E w \in Spaces, s \in Forms : Update(w, s))
        \/ SignOut \/ Stay \/ Confirm \/ Finish \/ (step = "gone" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Finish)

BeforeLeaving == step = "leaving" /\ ~confirmed => \A w \in Spaces : form[w] \in Quiet
ReloadWarning == HasDraft(form) <=> (\E w \in Spaces : form[w] \notin Quiet)
NamedDrafts == step = "ask" => \A w \in Spaces :
  /\ (shown[w] # "none") <=> (form[w] \notin Quiet)
  /\ (shown[w] = "text") <=> (form[w] = "text")
PossibleArrival == step = "ask" => \A w \in Spaces :
  (shown[w] = "possible") <=> (form[w] \in Uncertain)
Cleared == step = "gone" => form = Blank
Answer == (step = "leaving") ~> (step # "leaving")
====
