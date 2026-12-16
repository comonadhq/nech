---------------------------- MODULE B20Adapters ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxLog, MaxAtt

None      == "none"
NoT       == <<>>
Modes     == {"inbound", "outbound", "a2a"}

Senders   == {"h", "k", "u"}
Channels  == {"email", "telegram"}
Approver  == "h"
EventIds  == {"e1", "e2"}
Acts      == {"send", "decide", "admin"}
Decisions == {"approve", "decline"}
BindSt    == {"none", "active", "revoked"}
CodeSt    == {"fresh", "consumed", "expired"}
InOuts    == {"ok", "unsigned", "unbound", "dup", "tampered", "forbidden", "bound", "invalid"}

Bindings  == {"b1", "b2", "b3", "b4"}
Notify    == [b \in Bindings |-> b # "b2"]
Paused    == [b \in Bindings |-> b = "b3"]
Workers   == {"w1", "w2"}
DSt       == {"none", "pending", "leased", "sent", "dead"}
LeaseSt   == {"none", "live", "stale"}
Reasons   == {None, "revoked", "max", "terminal"}
Verdicts  == {"sent", "retry", "terminal"}

RStates   == {"none", "requested", "accepted", "needs_input", "submitted",
              "completed", "declined", "failed", "cancelled", "expired"}
OpenReq   == {"requested", "accepted", "needs_input", "submitted"}
RTerminal == {"completed", "declined", "failed", "cancelled", "expired"}
Callers   == {"r", "a", "x"}
Parties   == {"r", "a"}
TaskIds   == {"q1", "q9"}
Moves     == {<<"a", "requested", "accepted">>, <<"a", "requested", "declined">>,
              <<"a", "accepted", "needs_input">>, <<"a", "accepted", "submitted">>,
              <<"a", "accepted", "failed">>, <<"r", "submitted", "completed">>}
TaskSt    == {"submitted", "working", "input-required", "completed", "rejected", "failed", "canceled", "unknown"}
Lifecycle == {<<"none", "requested">>, <<"needs_input", "accepted">>} \cup {<<m[2], m[3]>> : m \in Moves}
             \cup {<<s, s>> : s \in RStates \ {"none"}} \cup (OpenReq \X {"cancelled", "expired"})
MirrorPairs == {<<"requested", "submitted">>, <<"accepted", "working">>, <<"submitted", "working">>,
                <<"needs_input", "input-required">>, <<"completed", "completed">>,
                <<"declined", "rejected">>, <<"failed", "failed">>, <<"cancelled", "canceled">>,
                <<"expired", "failed">>}

Probes    == {"unsignedRefused", "replayRefused", "adminRefused", "codeBound", "codeExpired",
              "revokedRefused", "tamperedRefused", "adapterDecided", "raceRefused",
              "staleComplete", "deadRevoked", "maxAttempts", "sentOnce", "reclaimed",
              "terminalVerdict", "reboundFanOut", "finalRetry", "retryBackoff",
              "cancelRefused", "canceled", "inputRequired", "followUpResumed"}

ModeProbes == [m \in Modes |->
  CASE m = "inbound"  -> {"unsignedRefused", "replayRefused", "adminRefused", "codeBound", "codeExpired",
                          "revokedRefused", "tamperedRefused", "adapterDecided", "raceRefused"}
    [] m = "outbound" -> {"staleComplete", "deadRevoked", "maxAttempts", "sentOnce", "reclaimed",
                          "terminalVerdict", "reboundFanOut", "finalRetry", "retryBackoff"}
    [] OTHER          -> {"cancelRefused", "canceled", "inputRequired", "followUpResumed"}]

VARIABLES mode,
          bind, code, replays, log, bindLog, revd, appr, dec, lastIn, pend,
          bst, nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, due, reason, pidN, wk, term, lastCmp,
          rs, late, lastGet, lastCan, aterm, cancelledBy, step, lastFol,
          armed, hit

inVars  == <<bind, code, replays, log, bindLog, revd, appr, dec, lastIn, pend>>
outVars == <<bst, nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, due, reason, pidN, wk, term, lastCmp>>
a2aVars == <<rs, late, lastGet, lastCan, aterm, cancelledBy, step, lastFol>>
vars    == <<mode, inVars, outVars, a2aVars, armed, hit>>

Flip(d)     == IF d = "approve" THEN "decline" ELSE "approve"
Elig(b)     == bst[b] = "active" /\ Notify[b] /\ ~Paused[b]
A2AState(s) == CASE s = "requested"   -> "submitted"
                 [] s = "accepted"    -> "working"
                 [] s = "submitted"   -> "working"
                 [] s = "needs_input" -> "input-required"
                 [] s = "completed"   -> "completed"
                 [] s = "declined"    -> "rejected"
                 [] s = "failed"      -> "failed"
                 [] s = "cancelled"   -> "canceled"
                 [] s = "expired"     -> "failed"
                 [] OTHER             -> "unknown"

TypeOK ==
  /\ mode \in Modes
  /\ bind \in [Senders \X Channels -> BindSt] /\ code \in CodeSt /\ replays \subseteq EventIds
  /\ Len(log) <= MaxLog
  /\ \A i \in 1..Len(log) : log[i] \in EventIds \X Senders \X Acts \X BOOLEAN \X BindSt \X Channels \X BOOLEAN
  /\ Len(bindLog) <= 2 /\ \A i \in 1..Len(bindLog) : bindLog[i] \in CodeSt \X BOOLEAN \X EventIds
  /\ revd \subseteq Senders \X Channels
  /\ appr \in {"pending"} \cup Decisions
  /\ dec \in {NoT} \cup (Senders \X Decisions)
  /\ lastIn \in {NoT} \cup (InOuts \X (Acts \cup {"start"}) \X EventIds \X BOOLEAN)
  /\ pend \in {NoT} \cup (EventIds \X Senders \X Channels \X Acts \X Decisions \X BOOLEAN \X BOOLEAN)
  /\ bst \in [Bindings -> {"none", "active", "revoked"}] /\ nrow \in [Bindings -> 0..2]
  /\ insBad \in BOOLEAN /\ lateIns \in BOOLEAN /\ axDone \in BOOLEAN /\ oxDone \in BOOLEAN
  /\ dst \in DSt /\ tok \in 0..(MaxAtt + 2) /\ att \in 0..(MaxAtt + 1)
  /\ lease \in LeaseSt /\ due \in BOOLEAN /\ reason \in Reasons /\ pidN \in 0..2
  /\ wk \in [Workers -> {NoT} \cup ((1..(MaxAtt + 1)) \X BOOLEAN \X BOOLEAN)]
  /\ term \in {None, "sent", "dead"}
  /\ lastCmp \in {NoT} \cup (Verdicts \X BOOLEAN \X (0..(MaxAtt + 2)) \X (0..(MaxAtt + 2)) \X DSt \X BOOLEAN \X BOOLEAN
                            \X BOOLEAN \X DSt \X BOOLEAN)
  /\ rs \in RStates /\ late \in BOOLEAN
  /\ lastGet \in {NoT} \cup (TaskIds \X (TaskSt \cup {None}) \X RStates)
  /\ lastCan \in {NoT} \cup (Callers \X RStates \X BOOLEAN)
  /\ aterm \in RTerminal \cup {None} /\ cancelledBy \in Callers \cup {None}
  /\ step \in {NoT} \cup (RStates \X RStates) /\ lastFol \in {NoT} \cup (Callers \X RStates \X RStates)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ bind = [p \in Senders \X Channels |-> IF p[2] = "email" /\ p[1] # "u" THEN "active" ELSE "none"]
  /\ code = "fresh" /\ replays = {} /\ log = <<>> /\ bindLog = <<>>
  /\ revd = {}
  /\ appr = "pending" /\ dec = NoT /\ lastIn = NoT /\ pend = NoT
  /\ bst = [b \in Bindings |-> IF b = "b4" THEN "none" ELSE "active"] /\ nrow = [b \in Bindings |-> 0]
  /\ insBad = FALSE /\ lateIns = FALSE /\ axDone = FALSE /\ oxDone = FALSE
  /\ dst = "none" /\ tok = 0 /\ att = 0 /\ lease = "none" /\ due = TRUE
  /\ reason = None /\ pidN = 0 /\ wk = [w \in Workers |-> NoT] /\ term = None /\ lastCmp = NoT
  /\ rs = "none" /\ late = FALSE /\ lastGet = NoT /\ lastCan = NoT /\ aterm = None /\ cancelledBy = None
  /\ step = NoT /\ lastFol = NoT
  /\ armed = None /\ hit = {}

Start(e, sig) ==
  /\ Len(bindLog) < 2 /\ pend = NoT
  /\ LET ok  == sig /\ e \notin replays /\ code = "fresh"
         out == IF ~sig THEN "unsigned" ELSE IF e \in replays THEN "dup" ELSE IF ok THEN "bound" ELSE "invalid"
     IN /\ replays' = IF ok THEN replays \cup {e} ELSE replays
        /\ code' = IF ok THEN "consumed" ELSE code
        /\ bind' = IF ok THEN [bind EXCEPT ![<<"h", "telegram">>] = "active"] ELSE bind
        /\ bindLog' = IF ok THEN Append(bindLog, <<code, sig, e>>) ELSE bindLog
        /\ lastIn' = <<out, "start", e, FALSE>>
  /\ UNCHANGED <<log, revd, appr, dec, pend>>

CodeTick ==
  /\ code = "fresh"
  /\ code' = "expired"
  /\ UNCHANGED <<bind, replays, log, bindLog, revd, appr, dec, lastIn, pend>>

Resolve(e, s, ch, a, d, t, sig) ==
  /\ pend = NoT /\ Len(log) < MaxLog
  /\ LET bound == bind[<<s, ch>>] = "active"
         ok    == sig /\ bound
         out   == IF ~sig THEN "unsigned" ELSE "unbound"
     IN IF ok
        THEN /\ pend' = <<e, s, ch, a, d, t, sig>> /\ lastIn' = lastIn
        ELSE /\ pend' = pend /\ lastIn' = <<out, a, e, <<s, ch>> \in revd>>
  /\ UNCHANGED <<bind, code, replays, log, bindLog, revd, appr, dec>>

Write ==
  /\ pend # NoT
  /\ LET e     == pend[1]
         s     == pend[2]
         ch    == pend[3]
         a     == pend[4]
         d     == pend[5]
         t     == pend[6]
         sig   == pend[7]
         live  == bind[<<s, ch>>] = "active"
         dup   == e \in replays
         auth  == "adapter"
         allow == CASE a = "admin"  -> auth = "jwt"
                    [] a = "decide" -> s = Approver /\ appr = "pending" /\ ~t
                    [] OTHER        -> TRUE
         go    == live /\ ~dup /\ allow
         out   == IF ~live THEN "unbound" ELSE IF dup THEN "dup"
                  ELSE IF a = "decide" /\ t THEN "tampered" ELSE IF ~allow THEN "forbidden" ELSE "ok"
     IN /\ replays' = IF go THEN replays \cup {e} ELSE replays
        /\ log' = IF go THEN Append(log, <<e, s, a, sig, bind[<<s, ch>>], ch, <<s, ch>> \in revd>>) ELSE log
        /\ appr' = IF go /\ a = "decide" THEN (IF t THEN Flip(d) ELSE d) ELSE appr
        /\ dec' = IF go /\ a = "decide" THEN <<s, d>> ELSE dec
        /\ lastIn' = <<out, a, e, <<s, ch>> \in revd>>
  /\ pend' = NoT
  /\ UNCHANGED <<bind, code, bindLog, revd>>

RevokeBinding(s, ch) ==
  /\ bind[<<s, ch>>] = "active"
  /\ bind' = [bind EXCEPT ![<<s, ch>>] = "revoked"]
  /\ revd' = revd \cup {<<s, ch>>}
  /\ UNCHANGED <<code, replays, log, bindLog, appr, dec, lastIn, pend>>

InAct ==
  \/ \E e \in EventIds, sig \in BOOLEAN : Start(e, sig)
  \/ CodeTick
  \/ \E e \in EventIds :
       \/ Resolve(e, "h", "email", "send", "approve", FALSE, FALSE)
       \/ Resolve(e, "u", "email", "send", "approve", FALSE, TRUE)
       \/ \E a \in {"send", "admin"} : Resolve(e, "k", "email", a, "approve", FALSE, TRUE)
       \/ Resolve(e, "k", "email", "decide", "approve", FALSE, TRUE)
       \/ \E ch \in Channels : Resolve(e, "h", ch, "send", "approve", FALSE, TRUE)
       \/ \E d \in Decisions : Resolve(e, "h", "email", "decide", d, FALSE, TRUE)
       \/ Resolve(e, "h", "email", "decide", "approve", TRUE, TRUE)
  \/ Write
  \/ \E p \in {<<"h", "email">>, <<"h", "telegram">>, <<"k", "email">>} : RevokeBinding(p[1], p[2])

ExpandAdapters ==
  /\ ~oxDone
  /\ LET tg  == {b \in Bindings : bst[b] = "active" /\ Notify[b] /\ ~Paused[b]}
         new == {b \in tg : nrow[b] = 0}
     IN /\ nrow' = [b \in Bindings |-> IF b \in new THEN nrow[b] + 1 ELSE nrow[b]]
        /\ insBad' = (insBad \/ \E b \in new : ~Elig(b))
        /\ lateIns' = (lateIns \/ (oxDone /\ new # {}))
        /\ dst' = IF "b1" \in new THEN "pending" ELSE dst
  /\ axDone' = TRUE
  /\ UNCHANGED <<bst, oxDone, tok, att, lease, due, reason, pidN, wk, term, lastCmp>>

ExpandOutbox ==
  /\ axDone /\ ~oxDone
  /\ oxDone' = TRUE
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, dst, tok, att, lease, due, reason, pidN, wk, term, lastCmp>>

RevokeTarget ==
  /\ bst["b1"] = "active"
  /\ bst' = [bst EXCEPT !["b1"] = "revoked"]
  /\ UNCHANGED <<nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, due, reason, pidN, wk, term, lastCmp>>

Rebind ==
  /\ bst["b1"] = "revoked" /\ bst["b4"] = "none"
  /\ bst' = [bst EXCEPT !["b4"] = "active"]
  /\ UNCHANGED <<nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, due, reason, pidN, wk, term, lastCmp>>

Claim(w) ==
  /\ wk[w] = NoT
  /\ (dst = "pending" /\ due) \/ (dst = "leased" /\ lease = "stale")
  /\ LET live == bst["b1"] = "active"
         full == att >= MaxAtt
     IN IF ~live \/ full
        THEN /\ dst' = "dead" /\ lease' = "none"
             /\ reason' = IF ~live THEN "revoked" ELSE "max"
             /\ term' = IF term = None THEN "dead" ELSE term
             /\ tok' = tok + 1
             /\ UNCHANGED <<att, wk, due>>
        ELSE /\ dst' = "leased" /\ lease' = "live"
             /\ tok' = tok + 1 /\ att' = att + 1
             /\ wk' = [wk EXCEPT ![w] = <<tok + 1, bst["b1"] = "active", FALSE>>]
             /\ UNCHANGED <<reason, term, due>>
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, oxDone, pidN, lastCmp>>

ExpireLease ==
  /\ dst = "leased" /\ lease = "live"
  /\ lease' = "stale"
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, due, reason, pidN, wk, term, lastCmp>>

DueTick ==
  /\ dst = "pending" /\ ~due
  /\ due' = TRUE
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, reason, pidN, wk, term, lastCmp>>

Send(w) ==
  /\ wk[w] # NoT /\ ~wk[w][3]
  /\ wk' = [wk EXCEPT ![w] = <<@[1], @[2], TRUE>>]
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, oxDone, dst, tok, att, lease, due, reason, pidN, term, lastCmp>>

Complete(w, v) ==
  /\ wk[w] # NoT /\ wk[w][3]
  /\ UNCHANGED <<bst, nrow, insBad, lateIns, axDone, oxDone, tok, att>>
  /\ LET mine == wk[w][1]
         ok   == dst = "leased" /\ tok = mine
         last == att >= MaxAtt
         nd   == IF ~ok THEN dst ELSE IF v = "sent" THEN "sent" ELSE IF v = "terminal" \/ last THEN "dead" ELSE "pending"
     IN /\ dst' = nd
        /\ lease' = IF ok THEN "none" ELSE lease
        /\ due' = IF ok /\ v = "retry" THEN FALSE ELSE due
        /\ reason' = IF ok /\ v = "terminal" THEN "terminal" ELSE IF ok /\ v = "retry" /\ last THEN "max" ELSE reason
        /\ pidN' = IF ok /\ v = "sent" THEN pidN + 1 ELSE pidN
        /\ term' = IF term = None /\ ok /\ nd \in {"sent", "dead"} THEN nd ELSE term
        /\ lastCmp' = <<v, ok, mine, tok, dst, wk[w][2],
                        dst' # dst \/ tok' # tok \/ att' # att \/ pidN' # pidN, last, dst', due'>>
  /\ wk' = [wk EXCEPT ![w] = NoT]

OutAct ==
  \/ ExpandAdapters \/ ExpandOutbox \/ RevokeTarget \/ Rebind
  \/ \E w \in Workers : Claim(w) \/ Send(w)
  \/ \E w \in Workers, v \in Verdicts : Complete(w, v)
  \/ ExpireLease \/ DueTick

Create ==
  /\ rs = "none"
  /\ rs' = "requested"
  /\ step' = <<rs, rs'>>
  /\ UNCHANGED <<late, lastGet, lastCan, aterm, cancelledBy, lastFol>>

Move(who, from, to) ==
  /\ <<who, from, to>> \in Moves /\ rs = from
  /\ rs' = to
  /\ aterm' = IF aterm = None /\ to \in RTerminal THEN to ELSE aterm
  /\ step' = <<rs, rs'>>
  /\ UNCHANGED <<late, lastGet, lastCan, cancelledBy, lastFol>>

FollowUp(c, id) ==
  /\ c \in Parties /\ id = "q1" /\ rs # "none"
  /\ rs' = IF c = "r" /\ rs = "needs_input" THEN "accepted" ELSE rs
  /\ step' = <<rs, rs'>> /\ lastFol' = <<c, rs, rs'>>
  /\ UNCHANGED <<late, lastGet, lastCan, aterm, cancelledBy>>

Get(c, id) ==
  /\ LET found == c \in Parties /\ id = "q1" /\ rs # "none"
     IN lastGet' = <<id, IF found THEN A2AState(rs) ELSE None, rs>>
  /\ UNCHANGED <<rs, late, lastCan, aterm, cancelledBy, step, lastFol>>

Cancel(c, id) ==
  /\ id = "q1" /\ rs # "none"
  /\ LET ok == c = "r" /\ rs \in OpenReq
     IN /\ rs' = IF ok THEN "cancelled" ELSE rs
        /\ aterm' = IF ok /\ aterm = None THEN "cancelled" ELSE aterm
        /\ cancelledBy' = IF ok THEN c ELSE cancelledBy
        /\ lastCan' = <<c, rs, ok>>
  /\ step' = <<rs, rs'>>
  /\ UNCHANGED <<late, lastGet, lastFol>>

ReqTick ==
  /\ ~late /\ rs # "none"
  /\ late' = TRUE
  /\ UNCHANGED <<rs, lastGet, lastCan, aterm, cancelledBy, step, lastFol>>

Sweep ==
  /\ late /\ rs \in OpenReq
  /\ rs' = "expired"
  /\ aterm' = IF aterm = None THEN "expired" ELSE aterm
  /\ step' = <<rs, rs'>>
  /\ UNCHANGED <<late, lastGet, lastCan, cancelledBy, lastFol>>

A2AAct ==
  \/ Create
  \/ \E m \in Moves : Move(m[1], m[2], m[3])
  \/ \E c \in Callers, id \in TaskIds : FollowUp(c, id) \/ Get(c, id) \/ Cancel(c, id)
  \/ ReqTick \/ Sweep

Event(e) ==
  CASE e = "unsignedRefused" -> lastIn' # NoT /\ lastIn'[1] = "unsigned"
    [] e = "replayRefused"   -> lastIn' # NoT /\ lastIn'[1] = "dup" /\ lastIn'[2] # "start"
    [] e = "adminRefused"    -> lastIn' # NoT /\ lastIn'[1] = "forbidden" /\ lastIn'[2] = "admin"
    [] e = "codeBound"       -> lastIn' # NoT /\ lastIn'[1] = "bound"
    [] e = "codeExpired"     -> lastIn' # NoT /\ lastIn'[1] = "invalid" /\ code = "expired"
    [] e = "revokedRefused"  -> lastIn' # NoT /\ lastIn'[1] = "unbound" /\ lastIn'[4]
    [] e = "raceRefused"     -> pend # NoT /\ pend' = NoT /\ lastIn'[1] = "unbound"
    [] e = "tamperedRefused" -> lastIn' # NoT /\ lastIn'[1] = "tampered"
    [] e = "adapterDecided"  -> dec' # NoT /\ dec = NoT
    [] e = "staleComplete"   -> lastCmp' # NoT /\ ~lastCmp'[2] /\ lastCmp'[3] # lastCmp'[4]
    [] e = "deadRevoked"     -> reason' = "revoked"
    [] e = "maxAttempts"     -> reason' = "max"
    [] e = "sentOnce"        -> dst' = "sent" /\ pidN' = 1
    [] e = "reclaimed"       -> wk'["w1"] # NoT /\ wk'["w2"] # NoT
    [] e = "terminalVerdict" -> lastCmp' # NoT /\ lastCmp'[1] = "terminal" /\ lastCmp'[2]
                                /\ dst' = "dead" /\ reason' = "terminal"
    [] e = "finalRetry"      -> lastCmp' # NoT /\ lastCmp'[1] = "retry" /\ lastCmp'[2] /\ lastCmp'[8]
                                /\ dst' = "dead" /\ reason' = "max"
    [] e = "retryBackoff"    -> lastCmp' # NoT /\ lastCmp'[1] = "retry" /\ lastCmp'[2] /\ ~lastCmp'[8]
                                /\ dst' = "pending" /\ ~due'
    [] e = "reboundFanOut"   -> nrow'["b4"] = 1
    [] e = "cancelRefused"   -> lastCan' # NoT /\ ~lastCan'[3] /\ lastCan'[1] = "r"
    [] e = "canceled"        -> lastCan' # NoT /\ lastCan'[3]
    [] e = "followUpResumed" -> lastFol' # NoT /\ lastFol'[2] = "needs_input" /\ rs' = "accepted"
    [] OTHER                 -> lastGet' # NoT /\ lastGet'[2] = "input-required"

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed # None /\ Event(armed) THEN hit \cup {armed} ELSE hit

Arm(w) ==
  /\ w \in {}
  /\ w \in ModeProbes[mode]
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, inVars, outVars, a2aVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ mode = "inbound" /\ InAct /\ UNCHANGED <<mode, outVars, a2aVars>> /\ Trace
  \/ mode = "outbound" /\ OutAct /\ UNCHANGED <<mode, inVars, a2aVars>> /\ Trace
  \/ mode = "a2a" /\ A2AAct /\ UNCHANGED <<mode, inVars, outVars>> /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

NoUnsignedWrite        == /\ \A i \in 1..Len(log) : log[i][4]
                          /\ \A i \in 1..Len(bindLog) : bindLog[i][2]
ReplayOnce             == \A i, j \in 1..Len(log) : i < j => log[i][1] # log[j][1]
AdminNeverViaAdapter   == \A i \in 1..Len(log) : log[i][3] # "admin"
RevokedSilent          == \A i \in 1..Len(log) : ~log[i][7]
BoundOnlyWrites        == \A i \in 1..Len(log) : log[i][5] = "active"
CodeSingleUse          == Len(bindLog) <= 1
NoExpiredBind          == \A i \in 1..Len(bindLog) : bindLog[i][1] # "expired"
CallbackBindsDecision  == appr # "pending" => dec # NoT /\ appr = dec[2]
DecideOnlyApprover     == dec # NoT => dec[1] = Approver
DupImpliesWritten      == lastIn # NoT /\ lastIn[1] = "dup" =>
                            \/ \E i \in 1..Len(log) : log[i][1] = lastIn[3]
                            \/ \E i \in 1..Len(bindLog) : bindLog[i][3] = lastIn[3]

FanOutOnce             == \A b \in Bindings : nrow[b] <= 1
FanOutEligibleOnly     == ~insBad
NoFanOutAfterOutboxDone == ~lateIns
FencedComplete         == lastCmp # NoT /\ lastCmp[2] => lastCmp[3] = lastCmp[4] /\ lastCmp[5] = "leased"
ProviderIdOnce         == pidN <= 1 /\ (pidN = 1 => dst = "sent")
StaleCompleteNoEffect  == lastCmp # NoT /\ ~lastCmp[2] => ~lastCmp[7]
AttemptsBounded        == att <= MaxAtt
TerminalIsFinal        == term # None => dst = term
LeaseHeldOnlyWhenLeased == (dst = "leased") = (lease # "none")
ClaimSawActiveBinding  == lastCmp # NoT /\ lastCmp[1] = "sent" /\ lastCmp[2] => lastCmp[6]
ExpandBeforeOutboxDone == oxDone => axDone
SentHasProviderId      == dst = "sent" => pidN = 1
TerminalVerdictDeadLetters == lastCmp # NoT /\ lastCmp[1] = "terminal" /\ lastCmp[2] =>
                                dst = "dead" /\ reason = "terminal"
FinalRetryDeadLetters  == lastCmp # NoT /\ lastCmp[1] = "retry" /\ lastCmp[2] /\ lastCmp[8] =>
                            dst = "dead" /\ reason = "max"
RetryBacksOff          == lastCmp # NoT /\ lastCmp[1] = "retry" /\ lastCmp[2] /\ ~lastCmp[8] =>
                            lastCmp[9] = "pending" /\ ~lastCmp[10]
OneAttemptPerClaim     == tok = att \/ (tok = att + 1 /\ dst = "dead")

TaskMirrorsRequest     == lastGet # NoT /\ lastGet[2] # None => <<lastGet[3], lastGet[2]>> \in MirrorPairs
TaskIsRequest          == lastGet # NoT /\ lastGet[2] # None => lastGet[1] = "q1" /\ lastGet[3] # "none"
CancelOnlyRequester    == lastCan # NoT /\ lastCan[3] => lastCan[1] = "r"
CancelEffectByRequester == rs = "cancelled" => cancelledBy = "r"
CancelOnlyOpen         == lastCan # NoT /\ lastCan[3] => lastCan[2] \in OpenReq
TerminalStaysFinal     == aterm # None => rs = aterm
StepsFollowLifecycle   == step # NoT => step \in Lifecycle
FollowUpResumes        == lastFol # NoT =>
                            lastFol[3] = IF lastFol[1] = "r" /\ lastFol[2] = "needs_input" THEN "accepted" ELSE lastFol[2]

Witness(w)             == armed # w \/ w \notin hit
WitnessUnsignedRefused == Witness("unsignedRefused")
WitnessReplayRefused   == Witness("replayRefused")
WitnessAdminRefused    == Witness("adminRefused")
WitnessCodeBound       == Witness("codeBound")
WitnessCodeExpired     == Witness("codeExpired")
WitnessRevokedRefused  == Witness("revokedRefused")
WitnessTamperedRefused == Witness("tamperedRefused")
WitnessRaceRefused     == Witness("raceRefused")
WitnessAdapterDecided  == Witness("adapterDecided")
WitnessStaleComplete   == Witness("staleComplete")
WitnessDeadRevoked     == Witness("deadRevoked")
WitnessMaxAttempts     == Witness("maxAttempts")
WitnessSentOnce        == Witness("sentOnce")
WitnessReclaimed       == Witness("reclaimed")
WitnessTerminalVerdict == Witness("terminalVerdict")
WitnessReboundFanOut   == Witness("reboundFanOut")
WitnessFinalRetry      == Witness("finalRetry")
WitnessRetryBackoff    == Witness("retryBackoff")
WitnessCancelRefused   == Witness("cancelRefused")
WitnessCanceled        == Witness("canceled")
WitnessInputRequired   == Witness("inputRequired")
WitnessFollowUpResumed == Witness("followUpResumed")
=============================================================================
