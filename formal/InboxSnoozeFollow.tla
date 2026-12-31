---- MODULE InboxSnoozeFollow ----
EXTENDS Naturals

People == {"Alice", "Bob"}
VARIABLES clock, seq, until, cutoff, following, lastOther, authorOfLast, mentioned, leak, wrongWrite
vars == <<clock, seq, until, cutoff, following, lastOther, authorOfLast, mentioned, leak, wrongWrite>>

Init ==
    /\ clock = 0
    /\ seq = 1
    /\ until = [p \in People |-> 0]
    /\ cutoff = [p \in People |-> 0]
    /\ following = [p \in People |-> TRUE]
    /\ lastOther = [p \in People |-> 0]
    /\ authorOfLast = "none"
    /\ mentioned = {}
    /\ leak = FALSE
    /\ wrongWrite = FALSE

Read(viewer, owner) ==
    /\ viewer = owner
    /\ leak' = (viewer # owner)
    /\ UNCHANGED <<clock, seq, until, cutoff, following, lastOther, authorOfLast, mentioned, wrongWrite>>

Change(viewer, owner, op) ==
    /\ viewer = owner
    /\ op \in {"snooze", "wake", "follow", "mute"}
    /\ until' = [until EXCEPT ![owner] =
         CASE op = "snooze" -> clock + 1 [] op = "wake" -> 0 [] OTHER -> @]
    /\ cutoff' = [cutoff EXCEPT ![owner] =
         CASE op = "snooze" -> seq [] op = "wake" -> 0 [] OTHER -> @]
    /\ following' = [following EXCEPT ![owner] =
         CASE op = "follow" -> TRUE [] op = "mute" -> FALSE [] OTHER -> @]
    /\ wrongWrite' = (\E p \in People \ {viewer} :
          <<until'[p],cutoff'[p],following'[p]>> # <<until[p],cutoff[p],following[p]>>)
    /\ UNCHANGED <<clock, seq, lastOther, authorOfLast, mentioned, leak>>

Reply(author, recipients) ==
    /\ seq < 3
    /\ recipients \subseteq People \ {author}
    /\ seq' = seq + 1
    /\ lastOther' = [p \in People |-> IF author # p THEN seq' ELSE lastOther[p]]
    /\ authorOfLast' = author
    /\ mentioned' = recipients
    /\ following' = [following EXCEPT ![author] = TRUE]
    /\ UNCHANGED <<clock, until, cutoff, leak, wrongWrite>>

Tick ==
    /\ clock < 2
    /\ clock' = clock + 1
    /\ UNCHANGED <<seq, until, cutoff, following, lastOther, authorOfLast, mentioned, leak, wrongWrite>>

Next ==
    \/ \E v, p \in People : Read(v,p) \/ (\E op \in {"snooze","wake","follow","mute"} : Change(v,p,op))
    \/ \E a \in People, r \in SUBSET People : Reply(a,r)
    \/ Tick

Asleep(p) == clock < until[p] /\ lastOther[p] <= cutoff[p]
Visible(p) == lastOther[p] = seq /\ ~(Asleep(p) /\ seq <= cutoff[p])
              /\ (following[p] \/ p \in mentioned)

Spec == Init /\ [][Next]_vars
TypeOK == clock \in 0..2 /\ seq \in 1..3 /\ until \in [People -> 0..3]
          /\ cutoff \in [People -> 0..seq] /\ following \in [People -> BOOLEAN]
          /\ authorOfLast \in People \cup {"none"}
          /\ lastOther \in [People -> 0..seq] /\ mentioned \subseteq People
Privacy == ~leak /\ ~wrongWrite
EarlyWake == \A p \in People : (clock < until[p] /\ authorOfLast # p /\ seq > cutoff[p]) => ~Asleep(p)
Expiry == \A p \in People : clock >= until[p] => ~Asleep(p)
MentionBreakthrough == \A p \in mentioned : seq > cutoff[p] => Visible(p)
====
