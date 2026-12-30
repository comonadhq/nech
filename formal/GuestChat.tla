---- MODULE GuestChat ----
EXTENDS Naturals
VARIABLES active, drafts, written, sent, ending, history, oldest, newest
Scopes == {"channel", "first", "second"}
vars == <<active, drafts, written, sent, ending, history, oldest, newest>>

Init ==
  /\ active = "channel"
  /\ drafts = {}
  /\ written = {}
  /\ sent = {}
  /\ ending = "open"
  /\ history = {2, 3}
  /\ oldest = 2
  /\ newest = 3

Select(scope) ==
  /\ active' = scope
  /\ UNCHANGED <<drafts, written, sent, ending, history, oldest, newest>>

Write ==
  /\ drafts' = drafts \cup {active}
  /\ written' = written \cup {active}
  /\ sent' = sent \ {active}
  /\ UNCHANGED <<active, ending, history, oldest, newest>>

Send ==
  /\ active \in drafts
  /\ drafts' = drafts \ {active}
  /\ sent' = sent \cup {active}
  /\ UNCHANGED <<active, written, ending, history, oldest, newest>>

EndAccess(reason) ==
  /\ ending' = reason
  /\ drafts' = IF reason = "confirmed" THEN {} ELSE drafts
  /\ UNCHANGED <<active, written, sent, history, oldest, newest>>

Older ==
  /\ oldest' = 1
  /\ history' = history \cup {1, 2}
  /\ UNCHANGED <<active, drafts, written, sent, ending, newest>>

Refresh ==
  /\ newest' = 4
  /\ history' = history \cup {3, 4}
  /\ UNCHANGED <<active, drafts, written, sent, ending, oldest>>

Next ==
  \/ /\ ending = "open"
     /\ \/ \E s \in Scopes : Select(s)
        \/ Write \/ Send \/ Older \/ Refresh
        \/ \E r \in {"confirmed","other"} : EndAccess(r)
  \/ /\ ending # "open"
     /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars
TypeOK ==
  /\ active \in Scopes
  /\ drafts \cup written \cup sent \subseteq Scopes
  /\ history \subseteq 1..4
  /\ ending \in {"open","confirmed","other"}
OnlyConfirmationClearsText == drafts = (IF ending = "confirmed" THEN {} ELSE written \ sent)
LoadedHistoryStays == history = oldest..newest
====
