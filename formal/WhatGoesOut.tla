---- MODULE WhatGoesOut ----
CONSTANTS People, Labels

VARIABLES members, readers, named, inText, label, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, isFresh, hasNewMember, isSent, told, sentLabel

vars == <<members, readers, named, inText, label, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, isFresh, hasNewMember, isSent, told, sentLabel>>

CanGetIt == members \cap readers

Init ==
  /\ members \in SUBSET People
  /\ readers \in SUBSET People
  /\ named \in SUBSET People
  /\ inText \in SUBSET People
  /\ label \in Labels
  /\ isRead = FALSE
  /\ before = {}
  /\ afterChange = {}
  /\ onCard = {}
  /\ shownLabel = "none"
  /\ isChanged = FALSE
  /\ inOwnText = {}
  /\ isFresh = FALSE
  /\ hasNewMember = FALSE
  /\ isSent = FALSE
  /\ told = {}
  /\ sentLabel = "none"

Card(all, stay, own) == IF inText \subseteq own THEN all \cup (own \cap CanGetIt) ELSE stay \cup (own \cap CanGetIt)

Read ==
  /\ ~isSent
  /\ isRead' = TRUE
  /\ before' = (named \cup inText) \cap CanGetIt
  /\ afterChange' = named \cap CanGetIt
  /\ onCard' = IF isChanged THEN Card(before', afterChange', inOwnText) ELSE before'
  /\ shownLabel' = label
  /\ isFresh' = TRUE
  /\ hasNewMember' = FALSE
  /\ UNCHANGED <<members, readers, named, inText, label, isChanged, inOwnText, isSent, told, sentLabel>>

Leave(one) ==
  /\ ~isSent
  /\ one \in members
  /\ members' = members \ {one}
  /\ isFresh' = FALSE
  /\ UNCHANGED <<readers, named, inText, label, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, hasNewMember, isSent, told, sentLabel>>

Join(one) ==
  /\ ~isSent
  /\ one \notin members
  /\ members' = members \cup {one}
  /\ isFresh' = FALSE
  /\ hasNewMember' = TRUE
  /\ UNCHANGED <<readers, named, inText, label, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, isSent, told, sentLabel>>

Change(own) ==
  /\ isRead
  /\ ~isSent
  /\ isChanged' = TRUE
  /\ inOwnText' = own
  /\ onCard' = Card(before, afterChange, own)
  /\ UNCHANGED <<members, readers, named, inText, label, isRead, before, afterChange, shownLabel, isFresh, hasNewMember, isSent, told, sentLabel>>

UndoTheChange ==
  /\ isChanged
  /\ ~isSent
  /\ isChanged' = FALSE
  /\ inOwnText' = {}
  /\ onCard' = before
  /\ UNCHANGED <<members, readers, named, inText, label, isRead, before, afterChange, shownLabel, isFresh, hasNewMember, isSent, told, sentLabel>>

CallAgain(other) ==
  /\ ~isSent
  /\ other # label
  /\ label' = label
  /\ UNCHANGED <<members, readers, named, inText, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, isFresh, hasNewMember, isSent, told, sentLabel>>

Send ==
  /\ isRead
  /\ ~isSent
  /\ isSent' = TRUE
  /\ told' = (named \cup (IF isChanged THEN inOwnText ELSE inText)) \cap CanGetIt
  /\ sentLabel' = label
  /\ UNCHANGED <<members, readers, named, inText, label, isRead, before, afterChange, onCard, shownLabel, isChanged, inOwnText, isFresh, hasNewMember>>

StaysSent == isSent /\ UNCHANGED vars

Next ==
  \/ Read \/ UndoTheChange \/ Send \/ StaysSent
  \/ \E one \in People : Leave(one) \/ Join(one)
  \/ \E own \in SUBSET People : Change(own)
  \/ \E other \in Labels : CallAgain(other)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ {members, readers, named, inText, before, afterChange, onCard, inOwnText, told} \subseteq SUBSET People
  /\ {label} \subseteq Labels
  /\ {shownLabel, sentLabel} \subseteq Labels \cup {"none"}
  /\ {isRead, isChanged, isFresh, hasNewMember, isSent} \subseteq BOOLEAN

NobodyIsToldBehindTheCard == isSent /\ ~hasNewMember => told \subseteq onCard

AFreshCardIsExact == isSent /\ isFresh => told = onCard

TheLabelIsTheOneOfTheCard == isSent => sentLabel = shownLabel
====
