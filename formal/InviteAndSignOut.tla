---- MODULE InviteAndSignOut ----
CONSTANTS Tabs, Devices

VARIABLES stored, page, joins, refusals, dropped, sessions, signedOut, revoked, address, reply

vars == <<stored, page, joins, refusals, dropped, sessions, signedOut, revoked, address, reply>>

Invites == {"board", "other"}

Pages == [shows : Invites, from : {"cookie", "link", "old client"}]

Results == [from : {"cookie", "link", "old client"}, same : BOOLEAN]

Blank == [shows |-> "nothing", from |-> "nothing"]

Init ==
  /\ stored = "nothing"
  /\ page = [tab \in Tabs |-> Blank]
  /\ joins = {}
  /\ refusals = {}
  /\ dropped = {}
  /\ sessions = Devices
  /\ signedOut = {}
  /\ revoked = FALSE
  /\ address = "own parameters"
  /\ reply = "same page"

StoreInvite(invite) ==
  /\ stored' = invite
  /\ UNCHANGED <<page, joins, refusals, dropped, sessions, signedOut, revoked, address, reply>>

OpenStoredInvite(tab, client) ==
  /\ stored # "nothing"
  /\ page' = [page EXCEPT ![tab] = [shows |-> stored, from |-> client]]
  /\ UNCHANGED <<stored, joins, refusals, dropped, sessions, signedOut, revoked, address, reply>>

OpenLink(tab, invite) ==
  /\ page' = [page EXCEPT ![tab] = [shows |-> invite, from |-> "link"]]
  /\ UNCHANGED <<stored, joins, refusals, dropped, sessions, signedOut, revoked, address, reply>>

JoinStoredInvite(tab) ==
  /\ page[tab].from \in {"cookie", "old client"}
  /\ stored # "nothing"
  /\ LET named == page[tab].from = "cookie"
         same == page[tab].shows = stored
         accepted == named /\ same
         result == [from |-> page[tab].from, same |-> same]
     IN
     /\ joins' = IF accepted THEN joins \cup {result} ELSE joins
     /\ refusals' = IF accepted THEN refusals ELSE refusals \cup {result}
     /\ stored' = IF accepted THEN "nothing" ELSE stored
  /\ UNCHANGED <<page, dropped, sessions, signedOut, revoked, address, reply>>

JoinByLink(tab) ==
  /\ page[tab].from = "link"
  /\ LET finished == stored = page[tab].shows IN
     /\ joins' = joins \cup {[from |-> "link", same |-> TRUE]}
     /\ stored' = IF finished THEN "nothing" ELSE stored
     /\ dropped' = IF stored' = "nothing" /\ stored \notin {"nothing", page[tab].shows} THEN dropped \cup {stored} ELSE dropped
  /\ UNCHANGED <<page, refusals, sessions, signedOut, revoked, address, reply>>

SignOut(device) ==
  /\ device \in sessions
  /\ signedOut' = signedOut \cup {device}
  /\ sessions' = sessions \ {device}
  /\ UNCHANGED <<stored, page, joins, refusals, dropped, revoked, address, reply>>

RevokeAccount ==
  /\ ~revoked
  /\ revoked' = TRUE
  /\ sessions' = {}
  /\ UNCHANGED <<stored, page, joins, refusals, dropped, signedOut, address, reply>>

SendFormWithoutScripts ==
  /\ address' = "own parameters"
  /\ reply' = "same page"
  /\ UNCHANGED <<stored, page, joins, refusals, dropped, sessions, signedOut, revoked>>

OpenSignInAddress ==
  /\ address' = "own parameters"
  /\ UNCHANGED <<stored, page, joins, refusals, dropped, sessions, signedOut, revoked, reply>>

Next ==
  \/ \E invite \in Invites : StoreInvite(invite)
  \/ \E tab \in Tabs, client \in {"cookie", "old client"} : OpenStoredInvite(tab, client)
  \/ \E tab \in Tabs, invite \in Invites : OpenLink(tab, invite)
  \/ \E tab \in Tabs : JoinStoredInvite(tab)
  \/ \E tab \in Tabs : JoinByLink(tab)
  \/ \E device \in Devices : SignOut(device)
  \/ RevokeAccount
  \/ SendFormWithoutScripts
  \/ OpenSignInAddress

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ stored \in Invites \cup {"nothing"}
  /\ page \in [Tabs -> Pages \cup {Blank}]
  /\ joins \subseteq Results
  /\ refusals \subseteq Results
  /\ dropped \subseteq Invites
  /\ sessions \subseteq Devices
  /\ signedOut \subseteq Devices
  /\ revoked \in BOOLEAN
  /\ address \in {"own parameters", "form fields"}
  /\ reply \in {"same page", "error"}

JoinFollowsThePage == \A join \in joins : join.same

OldPageJoinsNothing == \A join \in joins : join.from # "old client"

SameInviteIsNeverRefused ==
  \A refusal \in refusals : refusal.from = "old client" \/ ~refusal.same

InviteOfADifferentTabStays == dropped = {}

SignOutEndsOneSession == revoked \/ sessions = Devices \ signedOut

RevokedAccountHasNoSession == revoked => sessions = {}

AddressHasNoField == address = "own parameters"

FormOpensTheSamePage == reply = "same page"
====
