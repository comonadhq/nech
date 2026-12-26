---- MODULE BackShowsItsChat ----
EXTENDS Naturals

CONSTANTS Chats, None

VARIABLES address, router, loads, changed, known, next, last

vars == <<address, router, loads, changed, known, next, last>>

Init ==
  /\ address \in Chats
  /\ router = address
  /\ loads = None
  /\ changed = FALSE
  /\ known = address
  /\ next = None
  /\ last = "load"

AfterWrite(chat) == IF next \in {None, chat} THEN chat ELSE None

PressKnownRoute(chat) ==
  /\ router' = chat
  /\ loads' = None
  /\ changed' = TRUE
  /\ known' = None
  /\ next' = chat
  /\ last' = "press"
  /\ UNCHANGED address

PressNewRoute(chat) ==
  /\ loads' = chat
  /\ known' = None
  /\ next' = chat
  /\ last' = "press"
  /\ UNCHANGED <<address, router, changed>>

Answer ==
  /\ loads # None
  /\ router' = loads
  /\ loads' = None
  /\ changed' = TRUE
  /\ last' = "answer"
  /\ UNCHANGED <<address, known, next>>

Fail ==
  /\ loads # None
  /\ loads' = None
  /\ last' = "answer"
  /\ UNCHANGED <<address, router, changed, known, next>>

Redirect(chat) ==
  /\ changed
  /\ router' = chat
  /\ last' = "answer"
  /\ UNCHANGED <<address, loads, changed, known, next>>

Arrive ==
  /\ changed
  /\ loads = None
  /\ address' = router
  /\ changed' = FALSE
  /\ known' = AfterWrite(router)
  /\ next' = None
  /\ last' = "arrive"
  /\ UNCHANGED <<router, loads>>

OpenLayer ==
  /\ router' = address
  /\ loads' = None
  /\ changed' = FALSE
  /\ known' = AfterWrite(address)
  /\ next' = None
  /\ last' = "layer"
  /\ UNCHANGED address

Back(chat) ==
  /\ address' = chat
  /\ router' = IF known = chat THEN router ELSE chat
  /\ loads' = None
  /\ changed' = FALSE
  /\ known' = chat
  /\ next' = None
  /\ last' = "back"

Next ==
  \/ Answer
  \/ Fail
  \/ Arrive
  \/ OpenLayer
  \/ \E chat \in Chats : PressKnownRoute(chat) \/ PressNewRoute(chat) \/ Redirect(chat) \/ Back(chat)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ address \in Chats
  /\ router \in Chats
  /\ loads \in Chats \cup {None}
  /\ changed \in BOOLEAN
  /\ known \in Chats \cup {None}
  /\ next \in Chats \cup {None}
  /\ last \in {"load", "press", "answer", "arrive", "layer", "back"}

BackShowsItsAddress == last = "back" => router = address

KnownIsTheRouter == known # None => known = router
====
