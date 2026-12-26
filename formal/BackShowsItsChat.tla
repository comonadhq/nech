---- MODULE BackShowsItsChat ----
EXTENDS Naturals

CONSTANTS Chats, Unknown

VARIABLES address, router, known, last

vars == <<address, router, known, last>>

Init ==
  /\ address \in Chats
  /\ router = address
  /\ known = address
  /\ last = "load"

AfterWrite(chat) == IF known = chat THEN known ELSE Unknown

Press(chat) ==
  /\ router' = chat
  /\ known' = chat
  /\ last' = "press"
  /\ UNCHANGED address

Arrive ==
  /\ router # address
  /\ address' = router
  /\ known' = AfterWrite(router)
  /\ last' = "arrive"
  /\ UNCHANGED router

Redirect(chat) ==
  /\ router # address
  /\ router' = chat
  /\ address' = chat
  /\ known' = AfterWrite(chat)
  /\ last' = "arrive"

OpenLayer ==
  /\ router' = address
  /\ known' = AfterWrite(address)
  /\ last' = "layer"
  /\ UNCHANGED address

Back(chat) ==
  /\ address' = chat
  /\ router' = IF known = chat THEN router ELSE chat
  /\ known' = chat
  /\ last' = "back"

Next ==
  \/ Arrive
  \/ OpenLayer
  \/ \E chat \in Chats : Press(chat) \/ Redirect(chat) \/ Back(chat)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ address \in Chats
  /\ router \in Chats
  /\ known \in Chats \cup {Unknown}
  /\ last \in {"load", "press", "arrive", "layer", "back"}

BackShowsItsAddress == last = "back" => router = address

KnownIsTheRouter == known # Unknown => known = router
====
