---- MODULE AccessRules ----
EXTENDS Naturals

CONSTANTS People, Admin, Open, Closed, Accounts, Nobody

VARIABLES rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter, link

vars == <<rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

Rules == {"policy", "guest", "events", "adapter"}
Channels == {Open, Closed}
Generations == 0..2
None == 9

Manages(person, channel) ==
  \/ <<person, channel>> \in roles
  \/ person = Admin /\ channel = Open

Continues == signin.live /\ sub = signin.generation

Init ==
  /\ rule \in Rules
  /\ roles \in IF rule \in {"policy", "guest"} THEN SUBSET (People \X Channels) ELSE {{}}
  /\ policy = [by |-> Nobody, managed |-> TRUE]
  /\ paused = FALSE
  /\ woke = "none"
  /\ guest \in IF rule = "guest" THEN {{Open}, {Closed}} ELSE {{}}
  /\ token = [by |-> Nobody, managed |-> TRUE, revoked |-> FALSE]
  /\ signin = [live |-> TRUE, generation |-> 0, refreshes |-> 0]
  /\ sub = None
  /\ delivery = "none"
  /\ sent = [out |-> FALSE, live |-> FALSE]
  /\ kept = TRUE
  /\ adapter = [account |-> CHOOSE a \in Accounts : TRUE, on |-> TRUE]
  /\ link = Nobody

GiveRole(person, channel) ==
  /\ rule \in {"policy", "guest"}
  /\ roles' = roles \cup {<<person, channel>>}
  /\ UNCHANGED <<rule, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

TakeRole(person, channel) ==
  /\ rule \in {"policy", "guest"}
  /\ roles' = roles \ {<<person, channel>>}
  /\ UNCHANGED <<rule, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

SavePolicy(person) ==
  /\ rule = "policy"
  /\ Manages(person, Closed)
  /\ policy' = [by |-> person, managed |-> Manages(person, Closed)]
  /\ UNCHANGED <<rule, roles, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

SetPause(person) ==
  /\ rule = "policy"
  /\ person = Admin
  /\ paused' = ~paused
  /\ woke' = "none"
  /\ UNCHANGED <<rule, roles, policy, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

Wake ==
  /\ rule = "policy"
  /\ ~paused
  /\ woke' = "sent"
  /\ UNCHANGED <<rule, roles, policy, paused, guest, token, signin, sub, delivery, sent, kept, adapter, link>>

JoinChannel(channel) ==
  /\ rule = "guest"
  /\ ~token.revoked
  /\ guest' = guest \cup {channel}
  /\ UNCHANGED <<rule, roles, policy, paused, woke, token, signin, sub, delivery, sent, kept, adapter, link>>

ReplaceToken(person) ==
  /\ rule = "guest"
  /\ ~token.revoked
  /\ \A channel \in guest : Manages(person, channel)
  /\ token' = [by |-> person,
               managed |-> \A channel \in guest : Manages(person, channel),
               revoked |-> FALSE]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, signin, sub, delivery, sent, kept, adapter, link>>

RevokeGuest ==
  /\ rule = "guest"
  /\ token' = [token EXCEPT !.by = Nobody, !.revoked = TRUE]
  /\ guest' = {}
  /\ UNCHANGED <<rule, roles, policy, paused, woke, signin, sub, delivery, sent, kept, adapter, link>>

Subscribe ==
  /\ rule = "events"
  /\ signin.live
  /\ sub' = signin.generation
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, delivery, sent, kept, adapter, link>>

Refresh ==
  /\ rule = "events"
  /\ signin.live
  /\ signin.refreshes < 2
  /\ signin' = [signin EXCEPT !.refreshes = @ + 1]
  /\ kept' = (Continues => (signin'.live /\ sub = signin'.generation))
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, sub, delivery, sent, adapter, link>>

EndSignIn ==
  /\ rule = "events"
  /\ signin.live
  /\ signin' = [signin EXCEPT !.live = FALSE]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, sub, delivery, sent, kept, adapter, link>>

SignInAgain ==
  /\ rule = "events"
  /\ ~signin.live
  /\ signin.generation < 2
  /\ signin' = [live |-> TRUE, generation |-> signin.generation + 1, refreshes |-> 0]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, sub, delivery, sent, kept, adapter, link>>

Expand ==
  /\ rule = "events"
  /\ delivery = "none"
  /\ Continues
  /\ delivery' = "waiting"
  /\ sent' = [out |-> FALSE, live |-> FALSE]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, kept, adapter, link>>

Claim ==
  /\ rule = "events"
  /\ delivery = "waiting"
  /\ delivery' = "none"
  /\ sent' = [out |-> Continues, live |-> Continues]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, kept, adapter, link>>

LinkPerson ==
  /\ rule = "adapter"
  /\ adapter.on
  /\ link = Nobody
  /\ link' = adapter.account
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter>>

EndLink ==
  /\ rule = "adapter"
  /\ link' = Nobody
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, adapter>>

SaveAccount(account) ==
  /\ rule = "adapter"
  /\ account = adapter.account \/ link = Nobody
  /\ adapter' = [adapter EXCEPT !.account = account]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, link>>

Turn(on) ==
  /\ rule = "adapter"
  /\ adapter' = [adapter EXCEPT !.on = on]
  /\ UNCHANGED <<rule, roles, policy, paused, woke, guest, token, signin, sub, delivery, sent, kept, link>>

Rest ==
  /\ rule = "events"
  /\ UNCHANGED vars

Next ==
  \/ \E person \in People, channel \in Channels : GiveRole(person, channel) \/ TakeRole(person, channel)
  \/ \E person \in People : SavePolicy(person) \/ SetPause(person) \/ ReplaceToken(person)
  \/ Wake
  \/ \E channel \in Channels : JoinChannel(channel)
  \/ RevokeGuest
  \/ Subscribe
  \/ Refresh
  \/ EndSignIn
  \/ SignInAgain
  \/ Expand
  \/ Claim
  \/ LinkPerson
  \/ EndLink
  \/ \E account \in Accounts : SaveAccount(account)
  \/ \E on \in BOOLEAN : Turn(on)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ rule \in Rules
  /\ roles \subseteq People \X Channels
  /\ policy \in [by : People \cup {Nobody}, managed : BOOLEAN]
  /\ paused \in BOOLEAN
  /\ woke \in {"none", "sent"}
  /\ guest \subseteq Channels
  /\ token \in [by : People \cup {Nobody}, managed : BOOLEAN, revoked : BOOLEAN]
  /\ signin \in [live : BOOLEAN, generation : Generations, refreshes : 0..2]
  /\ sub \in Generations \cup {None}
  /\ delivery \in {"none", "waiting"}
  /\ sent \in [out : BOOLEAN, live : BOOLEAN]
  /\ kept \in BOOLEAN
  /\ adapter \in [account : Accounts, on : BOOLEAN]
  /\ link \in Accounts \cup {Nobody}

AManagerDecidesThePolicy == policy.managed

APausedWorkspaceSendsNoWake == paused => woke = "none"

AManagerOfEachChannelReplacesTheToken == token.managed

ARevokedGuestHasNoToken == token.revoked => token.by = Nobody /\ guest = {}

ALinkKeepsItsAccount == link # Nobody => link = adapter.account

AnEventLeavesOnlyWithLiveAccess == sent.out => sent.live

ARefreshKeepsTheSubscription == kept

TurningOffAlwaysWorks == rule = "adapter" => ENABLED Turn(FALSE)
====
