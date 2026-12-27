---- MODULE RuleMerge ----
EXTENDS Naturals

CONSTANTS Rules, Values, Versions

VARIABLES server, kind, base, newest, form, mine, asked, saw, wasBlind

vars == <<server, kind, base, newest, form, mine, asked, saw, wasBlind>>

Unseen == 99
Level(version, rules) == [version |-> version, rules |-> rules]
Start == Level(1, [rule \in Rules |-> 1])
NothingSeen == [rule \in Rules |-> Unseen]

Init ==
  /\ server = Start
  /\ kind = "viewing"
  /\ base = Start
  /\ newest = Start
  /\ form = Start.rules
  /\ mine = Start.rules
  /\ asked = {}
  /\ saw = NothingSeen
  /\ wasBlind = FALSE

Edit ==
  /\ kind = "viewing"
  /\ kind' = "editing"
  /\ base' = server
  /\ form' = server.rules
  /\ asked' = {}
  /\ saw' = NothingSeen
  /\ UNCHANGED <<server, newest, mine, wasBlind>>

Type(rule, value) ==
  /\ kind = "editing"
  /\ form' = [form EXCEPT ![rule] = value]
  /\ saw' = [saw EXCEPT ![rule] = base.rules[rule]]
  /\ UNCHANGED <<server, kind, base, newest, mine, asked, wasBlind>>

SecondPersonSaves(rules) ==
  /\ server.version < Versions
  /\ server' = Level(server.version + 1, rules)
  /\ UNCHANGED <<kind, base, newest, form, mine, asked, saw, wasBlind>>

Save ==
  /\ kind = "editing"
  /\ base.version = server.version
  /\ server.version < Versions
  /\ wasBlind' = (wasBlind \/ \E rule \in Rules :
       form[rule] # server.rules[rule] /\ saw[rule] # server.rules[rule])
  /\ server' = Level(server.version + 1, form)
  /\ kind' = "viewing"
  /\ UNCHANGED <<base, newest, form, mine, asked, saw>>

TheServerRefuses ==
  /\ kind = "editing"
  /\ base.version # server.version
  /\ kind' = "conflict"
  /\ newest' = server
  /\ UNCHANGED <<server, base, form, mine, asked, saw, wasBlind>>

IsMine(rule) == form[rule] # base.rules[rule]
IsTheirs(rule) == newest.rules[rule] # base.rules[rule]

Reload ==
  /\ kind = "conflict"
  /\ kind' = "editing"
  /\ form' = [rule \in Rules |->
       IF IsMine(rule) /\ ~IsTheirs(rule) THEN form[rule] ELSE newest.rules[rule]]
  /\ asked' = {rule \in Rules :
       IsMine(rule) /\ IsTheirs(rule) /\ form[rule] # newest.rules[rule]}
  /\ mine' = form
  /\ base' = newest
  /\ UNCHANGED <<server, newest, saw, wasBlind>>

UseOwnValue(rule) ==
  /\ kind = "editing"
  /\ rule \in asked
  /\ form' = [form EXCEPT ![rule] = mine[rule]]
  /\ saw' = [saw EXCEPT ![rule] = base.rules[rule]]
  /\ asked' = asked \ {rule}
  /\ UNCHANGED <<server, kind, base, newest, mine, wasBlind>>

Discard ==
  /\ kind # "viewing"
  /\ kind' = "viewing"
  /\ UNCHANGED <<server, base, newest, form, mine, asked, saw, wasBlind>>

Next ==
  \/ Edit
  \/ \E rule \in Rules, value \in Values : Type(rule, value)
  \/ \E rules \in [Rules -> Values] : SecondPersonSaves(rules)
  \/ Save
  \/ TheServerRefuses
  \/ Reload
  \/ \E rule \in Rules : UseOwnValue(rule)
  \/ Discard

Spec == Init /\ [][Next]_vars

NobodyReplacesAnUnseenValue == ~wasBlind

AQuestionNamesTwoValues ==
  \A rule \in asked : kind = "editing" => mine[rule] # base.rules[rule]

ADraftKnowsItsVersion ==
  kind = "editing" => base.version <= server.version
====
