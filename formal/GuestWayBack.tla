---- MODULE GuestWayBack ----
EXTENDS Naturals

CONSTANT MaxLink

Links == 1..MaxLink
Nobody == 0

VARIABLES link, here, page, opened, named, cause, hasLostUnnamed

vars == <<link, here, page, opened, named, cause, hasLostUnnamed>>

Init ==
  /\ link = [one \in Links |-> "fresh"]
  /\ here = Nobody
  /\ page = "none"
  /\ opened = Nobody
  /\ named = Nobody
  /\ cause = "none"
  /\ hasLostUnnamed = FALSE

OpenInvitation(one) ==
  /\ link[one] = "fresh"
  /\ page' = "invitation"
  /\ opened' = one
  /\ named' = here
  /\ cause' = "none"
  /\ UNCHANGED <<link, here, hasLostUnnamed>>

OpenDeadLink(one) ==
  /\ link[one] # "fresh"
  /\ page' = "dead link"
  /\ opened' = one
  /\ named' = here
  /\ cause' = "none"
  /\ UNCHANGED <<link, here, hasLostUnnamed>>

Join ==
  /\ page = "invitation"
  /\ link[opened] = "fresh"
  /\ link' = [link EXCEPT ![opened] = "used"]
  /\ hasLostUnnamed' = (hasLostUnnamed \/ (here # Nobody /\ named # here))
  /\ here' = opened
  /\ page' = "chat"
  /\ UNCHANGED <<opened, named, cause>>

LoseTheAnswerOfAJoin ==
  /\ page = "invitation"
  /\ link[opened] = "fresh"
  /\ link' = [link EXCEPT ![opened] = "used"]
  /\ here' \in {here, opened}
  /\ hasLostUnnamed' = (hasLostUnnamed
       \/ (here' # here /\ here # Nobody /\ named # here))
  /\ page' = "none"
  /\ UNCHANGED <<opened, named, cause>>

Stop(one) ==
  /\ link[one] = "fresh"
  /\ link' = [link EXCEPT ![one] = "stopped"]
  /\ UNCHANGED <<here, page, opened, named, cause, hasLostUnnamed>>

Leave ==
  /\ page = "chat"
  /\ here' = Nobody
  /\ page' = "none"
  /\ UNCHANGED <<link, opened, named, cause, hasLostUnnamed>>

Next ==
  \/ \E one \in Links : OpenInvitation(one) \/ OpenDeadLink(one) \/ Stop(one)
  \/ Join \/ LoseTheAnswerOfAJoin \/ Leave

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ link \in [Links -> {"fresh", "used", "stopped"}]
  /\ {here, opened, named} \subseteq Links \cup {Nobody}
  /\ page \in {"none", "invitation", "dead link", "chat"}
  /\ cause \in {"none", "used", "stopped"}
  /\ hasLostUnnamed \in BOOLEAN

ADeadLinkLeadsToTheChatOfThisBrowser == page = "dead link" => named = here

ADeadLinkTellsNoCause == page = "dead link" => cause = "none"

NoChatGoesAwayUnnamed == ~hasLostUnnamed
====
