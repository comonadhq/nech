---- MODULE WhatGoesOut ----
CONSTANTS People, Labels

VARIABLES members, named, inText, label, isRead, shown, shownAfterChange, shownLabel, isChanged, isFresh, isSent, told, sentLabel

vars == <<members, named, inText, label, isRead, shown, shownAfterChange, shownLabel, isChanged, isFresh, isSent, told, sentLabel>>

OnTheCard == IF isChanged THEN shownAfterChange ELSE shown

Init ==
  /\ members = People
  /\ named \in SUBSET People
  /\ inText \in SUBSET People
  /\ label \in Labels
  /\ isRead = FALSE
  /\ shown = {}
  /\ shownAfterChange = {}
  /\ shownLabel = "none"
  /\ isChanged = FALSE
  /\ isFresh = FALSE
  /\ isSent = FALSE
  /\ told = {}
  /\ sentLabel = "none"

Read ==
  /\ ~isSent
  /\ isRead' = TRUE
  /\ shown' = (named \cup inText) \cap members
  /\ shownAfterChange' = named \cap members
  /\ shownLabel' = label
  /\ isFresh' = TRUE
  /\ UNCHANGED <<members, named, inText, label, isChanged, isSent, told, sentLabel>>

Leave(one) ==
  /\ ~isSent
  /\ one \in members
  /\ members' = members \ {one}
  /\ isFresh' = FALSE
  /\ UNCHANGED <<named, inText, label, isRead, shown, shownAfterChange, shownLabel, isChanged, isSent, told, sentLabel>>

Change ==
  /\ isRead
  /\ ~isSent
  /\ isChanged' = ~isChanged
  /\ UNCHANGED <<members, named, inText, label, isRead, shown, shownAfterChange, shownLabel, isFresh, isSent, told, sentLabel>>

CallAgain(other) ==
  /\ ~isSent
  /\ other # label
  /\ label' = label
  /\ UNCHANGED <<members, named, inText, isRead, shown, shownAfterChange, shownLabel, isChanged, isFresh, isSent, told, sentLabel>>

Send ==
  /\ isRead
  /\ ~isSent
  /\ isSent' = TRUE
  /\ told' = (IF isChanged THEN named ELSE named \cup inText) \cap members
  /\ sentLabel' = label
  /\ UNCHANGED <<members, named, inText, label, isRead, shown, shownAfterChange, shownLabel, isChanged, isFresh>>

Next ==
  \/ Read \/ Change \/ Send
  \/ \E one \in People : Leave(one)
  \/ \E other \in Labels : CallAgain(other)

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ {members, named, inText, shown, shownAfterChange, told} \subseteq SUBSET People
  /\ {label} \subseteq Labels
  /\ {shownLabel, sentLabel} \subseteq Labels \cup {"none"}
  /\ {isRead, isChanged, isFresh, isSent} \subseteq BOOLEAN

NobodyIsToldBehindTheCard == isSent => told \subseteq OnTheCard

AFreshCardIsExact == isSent /\ isFresh => told = OnTheCard

TheLabelIsTheOneOfTheCard == isSent => sentLabel = shownLabel
====
