---- MODULE RuleMerge ----
EXTENDS Naturals

CONSTANTS Rules, Values, Versions

VARIABLES server, kind, base, newest, form, choices, saw, wrote, wasBlind, skipped

vars == <<server, kind, base, newest, form, choices, saw, wrote, wasBlind, skipped>>

None == 99
Level(version, rules) == [version |-> version, rules |-> rules]
Start == Level(1, [rule \in Rules |-> 1])
Nothing == [rule \in Rules |-> None]
Unanswered == [rule \in Rules |-> "unanswered"]

Init ==
  /\ server = Start
  /\ kind = "viewing"
  /\ base = Start
  /\ newest = Start
  /\ form = Start.rules
  /\ choices = Unanswered
  /\ saw = Nothing
  /\ wrote = Nothing
  /\ wasBlind = FALSE
  /\ skipped = FALSE

CloseTheDraft ==
  /\ kind' = "viewing"
  /\ base' = Start
  /\ newest' = Start
  /\ form' = Start.rules
  /\ choices' = Unanswered
  /\ saw' = Nothing
  /\ wrote' = Nothing

Edit ==
  /\ kind = "viewing"
  /\ kind' = "editing"
  /\ base' = server
  /\ form' = server.rules
  /\ UNCHANGED <<server, newest, choices, saw, wrote, wasBlind, skipped>>

Type(rule, value) ==
  /\ kind = "editing"
  /\ form' = [form EXCEPT ![rule] = value]
  /\ saw' = [saw EXCEPT ![rule] = base.rules[rule]]
  /\ wrote' = [wrote EXCEPT ![rule] = IF value = base.rules[rule] THEN None ELSE value]
  /\ UNCHANGED <<server, kind, base, newest, choices, wasBlind, skipped>>

SecondPersonSaves(rules) ==
  /\ server.version < Versions
  /\ server' = Level(server.version + 1, rules)
  /\ UNCHANGED <<kind, base, newest, form, choices, saw, wrote, wasBlind, skipped>>

Save ==
  /\ kind = "editing"
  /\ base.version = server.version
  /\ server.version < Versions
  /\ wasBlind' = (wasBlind \/ \E rule \in Rules :
       form[rule] # server.rules[rule] /\ saw[rule] # server.rules[rule])
  /\ server' = Level(server.version + 1, form)
  /\ CloseTheDraft
  /\ UNCHANGED skipped

TheServerRefuses ==
  /\ kind = "editing"
  /\ base.version # server.version
  /\ kind' = "conflict"
  /\ newest' = server
  /\ choices' = Unanswered
  /\ UNCHANGED <<server, base, form, saw, wrote, wasBlind, skipped>>

IsMine(rule) == form[rule] # base.rules[rule]
IsQuestion(rule) ==
  /\ IsMine(rule)
  /\ newest.rules[rule] # base.rules[rule]
  /\ newest.rules[rule] # form[rule]

Choose(rule, answer) ==
  /\ kind = "conflict"
  /\ IsQuestion(rule)
  /\ choices' = [choices EXCEPT ![rule] = answer]
  /\ UNCHANGED <<server, kind, base, newest, form, saw, wrote, wasBlind, skipped>>

AllAnswered == \A rule \in Rules : IsQuestion(rule) => choices[rule] # "unanswered"
UseOwn(rule) == IsMine(rule) /\ (~IsQuestion(rule) \/ choices[rule] = "mine")

Reload ==
  /\ kind = "conflict"
  /\ AllAnswered
  /\ skipped' = (skipped \/ ~AllAnswered)
  /\ kind' = "editing"
  /\ form' = [rule \in Rules |->
       IF UseOwn(rule) THEN form[rule] ELSE newest.rules[rule]]
  /\ saw' = [rule \in Rules |->
       IF choices[rule] = "mine" THEN newest.rules[rule] ELSE saw[rule]]
  /\ wrote' = [rule \in Rules |->
       IF choices[rule] = "saved" \/ wrote[rule] = newest.rules[rule] THEN None ELSE wrote[rule]]
  /\ choices' = Unanswered
  /\ base' = newest
  /\ UNCHANGED <<server, newest, wasBlind>>

Discard ==
  /\ kind # "viewing"
  /\ CloseTheDraft
  /\ UNCHANGED <<server, wasBlind, skipped>>

Next ==
  \/ Edit
  \/ \E rule \in Rules, value \in Values : Type(rule, value)
  \/ \E rules \in [Rules -> Values] : SecondPersonSaves(rules)
  \/ Save
  \/ TheServerRefuses
  \/ \E rule \in Rules, answer \in {"mine", "saved"} : Choose(rule, answer)
  \/ Reload
  \/ Discard

Spec == Init /\ [][Next]_vars

NobodyReplacesAnUnseenValue == ~wasBlind
EveryQuestionWasAnswered == ~skipped
NoOwnChangeGoesAway ==
  \A rule \in Rules : kind = "editing" /\ wrote[rule] # None => form[rule] = wrote[rule]
ADraftKnowsItsVersion ==
  kind = "editing" => base.version <= server.version
====
