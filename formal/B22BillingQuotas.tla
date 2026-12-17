---------------------------- MODULE B22BillingQuotas ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS CapBeta, CapTeam, MaxSpend, MaxFly

None      == "none"
NoT       == <<>>
Modes     == {"life", "connect", "agents", "store", "usage"}

Statuses  == {"beta_active", "trialing", "active", "past_due", "expired", "canceled"}
Rank      == [s \in Statuses |->
                CASE s = "beta_active" -> 1 [] s = "trialing" -> 2 [] s = "active" -> 3
                  [] s = "past_due" -> 4 [] s = "expired" -> 5 [] OTHER -> 6]
BModes    == {"beta", "paid"}
Subs      == {"s1", "s2"}
SubC      == [s \in Subs |-> IF s = "s1" THEN 1 ELSE 2]
Events    == {"e1", "e2", "e3", "e4", "e5", "e6"}
Ts        == [e \in Events |-> CASE e = "e1" -> 1 [] e = "e2" -> 2 [] e = "e3" -> 3
                                 [] e = "e4" -> 4 [] e = "e5" -> 4 [] OTHER -> 5]
EvSt      == [e \in Events |->
                CASE e = "e1" -> "trialing" [] e = "e2" -> "past_due" [] e = "e3" -> "active"
                  [] e = "e4" -> "expired" [] OTHER -> "canceled"]
Sub       == [e \in Events |-> IF e \in {"e1", "e2", "e6"} THEN "s1" ELSE "s2"]
RowSt     == {"none", "applied", "stale", "ignored"}
WhOuts    == {"applied", "stale", "ignored", "duplicate", "refused"}
Kinds     == {"mutate", "read", "revoke", "audit"}

Plans     == {"beta", "team"}
Cap(p)    == IF p = "beta" THEN CapBeta ELSE CapTeam
Min(a, b) == IF a < b THEN a ELSE b
Dims      == {"contacts", "invites", "agents"}
CDims     == {"contacts", "invites"}
AgentIds  == {"g1", "g2", "g3"}
GuestCnt  == {0, CapTeam}
Sess      == {"a", "b"}
Uploads   == {"s1", "s2"}
SKeys     == Uploads \cup {"x1"}
MKeys     == {"m1", "m2"}
MsgKeys   == MKeys \cup {"c1"}
Amt       == 0..(CapTeam + 2 * MaxFly * MaxSpend)
Admits    == {"invite", "redeem", "agent", "preflight", "publish", "xrequest", "append", "find"}
Charges   == {"invite", "redeem", "agent", "publish", "append"}
Allowed   == {"revoke", "revokeagent", "replay", "cancel", "record", "purge", "export"}
Ops       == Admits \cup Allowed

Probes    == {"lazyExpired", "sweptExpired", "graceSwept", "webhookExpired", "staleDropped", "tieStale",
              "duplicateIgnored", "recovered", "graceLocked", "canceledLocked", "readWhileLocked",
              "revokeWhileLocked", "auditWhileLocked", "replaced", "lateDeleteIgnored", "dupAfterReplace",
              "inviteCapped", "contactCapped", "guestFullRedeemed", "agentCapped", "downgradeClamped",
              "overCapKept", "connectRevokeLocked", "agentRevokeLocked", "agentRevokeRepeat", "slotReused",
              "raceRefused", "exportCharged", "revokedCounted", "purgeReleased",
              "messageCapped", "replayWhileLocked", "cancelWhileLocked", "tokensOvershoot",
              "tokensRefused", "monthReset"}

ModeProbes == [m \in Modes |->
  CASE m = "life"    -> {"lazyExpired", "sweptExpired", "graceSwept", "webhookExpired", "staleDropped",
                         "tieStale", "duplicateIgnored", "recovered", "graceLocked", "canceledLocked",
                         "readWhileLocked", "revokeWhileLocked", "auditWhileLocked", "replaced",
                         "lateDeleteIgnored", "dupAfterReplace"}
    [] m = "connect" -> {"inviteCapped", "contactCapped", "guestFullRedeemed", "downgradeClamped",
                         "overCapKept", "connectRevokeLocked"}
    [] m = "agents"  -> {"agentCapped", "agentRevokeLocked", "agentRevokeRepeat", "slotReused"}
    [] m = "store"   -> {"raceRefused", "exportCharged", "revokedCounted", "purgeReleased"}
    [] OTHER         -> {"messageCapped", "replayWhileLocked", "cancelWhileLocked", "tokensOvershoot",
                         "tokensRefused", "monthReset"}]

VARIABLES mode,
          bmode, st, lastE, rows, aud, trialOver, graceOver, expN, expAud, expBy, expDue, lastW, lastWh,
          cur, retired, appl,
          plan, locked, last,
          cnt, cmax, ceil, gCnt, ses, held, agl, agr, revAud, rdm, chg,
          sk, pre, xreq, purged, scnt,
          mk, mmonth, mcnt, tcnt, inflight, rolled, tspent, atRoll,
          armed, hit

lifeVars == <<bmode, st, lastE, rows, aud, trialOver, graceOver, expN, expAud, expBy, expDue, lastW, lastWh,
              cur, retired, appl>>
conVars  == <<cnt, cmax, ceil, gCnt, ses, held, rdm, chg>>
agtVars  == <<agl, agr, revAud>>
stoVars  == <<sk, pre, xreq, purged, scnt>>
useVars  == <<mk, mmonth, mcnt, tcnt, inflight, rolled, tspent, atRoll>>
vars     == <<mode, lifeVars, plan, locked, last, conVars, agtVars, stoVars, useVars, armed, hit>>

Locked    == (st = "trialing" /\ trialOver) \/ st \in {"expired", "canceled"} \/ (st = "past_due" /\ graceOver)
Due       == (st = "trialing" /\ trialOver) \/ (st = "past_due" /\ graceOver)
LastTs    == IF lastE = None THEN 0 ELSE Ts[lastE]
CurSeen   == {Ts[e] : e \in {x \in Events : rows[x] # "none" /\ Sub[x] = cur}}
Newest    == IF CurSeen = {} THEN 0 ELSE CHOOSE t \in CurSeen : \A u \in CurSeen : u <= t
Lim(d)    == IF d = "agents" THEN Cap(plan) ELSE Min(cmax[d], Cap(plan))

TypeOK ==
  /\ mode \in Modes
  /\ bmode \in BModes /\ st \in Statuses /\ lastE \in Events \cup {None}
  /\ rows \in [Events -> RowSt] /\ aud \in [Events -> 0..2]
  /\ trialOver \in BOOLEAN /\ graceOver \in BOOLEAN
  /\ expN \in 0..2 /\ expAud \in 0..2 /\ expBy \in {None, "sweep"} /\ expDue \in BOOLEAN
  /\ lastW \in {NoT} \cup (Kinds \X BOOLEAN \X BOOLEAN)
  /\ lastWh \in {NoT} \cup (WhOuts \X BOOLEAN \X BOOLEAN)
  /\ cur \in Subs \cup {None} /\ retired \subseteq Subs /\ appl \subseteq Events
  /\ plan \in Plans /\ locked \in BOOLEAN
  /\ last \in {NoT} \cup (Ops \X Amt \X BOOLEAN \X (0..CapTeam) \X BOOLEAN \X Amt)
  /\ cnt \in [Dims -> Amt] /\ cmax \in [CDims -> 0..CapTeam] /\ ceil \in [CDims -> 1..CapTeam]
  /\ gCnt \in GuestCnt /\ ses \in [Sess -> {"idle", "ok"}] /\ held \in Sess \cup {None}
  /\ agl \subseteq AgentIds /\ agr \subseteq AgentIds /\ revAud \in [AgentIds -> 0..2]
  /\ rdm \in {NoT} \cup (Amt \X Amt \X BOOLEAN)
  /\ chg \in {NoT} \cup ([CDims -> 0..CapTeam] \X [CDims -> 1..CapTeam])
  /\ sk \subseteq SKeys /\ pre \subseteq Uploads /\ xreq \subseteq {"x1"} /\ purged \subseteq sk /\ scnt \in Amt
  /\ mk \subseteq MsgKeys /\ mmonth \subseteq mk /\ mcnt \in Amt /\ tcnt \in Amt
  /\ inflight \in 0..(MaxFly + 1) /\ rolled \in BOOLEAN /\ tspent \in Amt
  /\ atRoll \in {NoT} \cup (Amt \X Amt)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ bmode \in BModes
  /\ st = IF bmode = "beta" THEN "beta_active" ELSE "trialing"
  /\ lastE = None /\ rows = [e \in Events |-> "none"] /\ aud = [e \in Events |-> 0]
  /\ trialOver = FALSE /\ graceOver = FALSE /\ expN = 0 /\ expAud = 0 /\ expBy = None /\ expDue = FALSE
  /\ lastW = NoT /\ lastWh = NoT
  /\ cur = None /\ retired = {} /\ appl = {}
  /\ plan \in Plans /\ locked = FALSE /\ last = NoT
  /\ cnt = [d \in Dims |-> 0] /\ ceil = [d \in CDims |-> Cap(plan)] /\ cmax = [d \in CDims |-> Cap(plan)]
  /\ gCnt \in GuestCnt /\ ses = [s \in Sess |-> "idle"] /\ held = None
  /\ agl = {} /\ agr = {} /\ revAud = [g \in AgentIds |-> 0] /\ rdm = NoT /\ chg = NoT
  /\ sk = {} /\ pre = {} /\ xreq = {} /\ purged = {} /\ scnt = 0
  /\ mk = {} /\ mmonth = {} /\ mcnt = 0 /\ tcnt = 0 /\ inflight = 0 /\ rolled = FALSE
  /\ tspent = 0 /\ atRoll = NoT
  /\ armed = None /\ hit = {}

Write(k) ==
  /\ LET blocked == k = "mutate" /\ ((st = "trialing" /\ trialOver) \/ st \in {"expired", "canceled"}
                                     \/ (st = "past_due" /\ graceOver))
     IN lastW' = <<k, ~blocked, Locked>>
  /\ UNCHANGED <<bmode, st, lastE, rows, aud, trialOver, graceOver, expN, expAud, expBy, expDue, lastWh,
                 cur, retired, appl>>

TrialTick ==
  /\ st = "trialing" /\ ~trialOver
  /\ trialOver' = TRUE
  /\ UNCHANGED <<bmode, st, lastE, rows, aud, graceOver, expN, expAud, expBy, expDue, lastW, lastWh,
                 cur, retired, appl>>

GraceTick ==
  /\ st = "past_due" /\ ~graceOver
  /\ graceOver' = TRUE
  /\ UNCHANGED <<bmode, st, lastE, rows, aud, trialOver, expN, expAud, expBy, expDue, lastW, lastWh,
                 cur, retired, appl>>

Sweep ==
  /\ \/ st = "trialing" /\ trialOver
     \/ st = "past_due" /\ graceOver
  /\ st' = "expired"
  /\ graceOver' = FALSE
  /\ expN' = expN + 1
  /\ expAud' = expAud + 1
  /\ expBy' = "sweep"
  /\ expDue' = Due
  /\ UNCHANGED <<bmode, lastE, rows, aud, trialOver, lastW, lastWh, cur, retired, appl>>

Webhook(e) ==
  /\ bmode = "paid"
  /\ aud[e] < 2
  /\ LET s     == Sub[e]
         dup   == rows[e] # "none"
         old   == s \in retired \/ (cur # None /\ s # cur /\ SubC[s] < SubC[cur])
         repl  == cur # None /\ s # cur /\ ~old
         tie   == ~repl /\ lastE # None /\ Ts[e] = Ts[lastE]
         newer == repl \/ lastE = None \/ Ts[e] > Ts[lastE] \/ (tie /\ Rank[EvSt[e]] > Rank[st])
         out   == IF dup THEN "duplicate" ELSE IF old THEN "ignored" ELSE IF newer THEN "applied" ELSE "stale"
     IN /\ rows' = IF out \in {"applied", "stale", "ignored"} THEN [rows EXCEPT ![e] = out] ELSE rows
        /\ aud' = IF out \in {"applied", "stale", "ignored"} THEN [aud EXCEPT ![e] = @ + 1] ELSE aud
        /\ appl' = IF out = "applied" THEN appl \cup {e} ELSE appl
        /\ retired' = IF out = "applied" /\ repl THEN retired \cup {cur}
                      ELSE IF out = "ignored" THEN retired \cup {s} ELSE retired
        /\ cur' = IF out = "applied" THEN s ELSE cur
        /\ lastE' = IF out = "applied" THEN e ELSE lastE
        /\ st' = IF out = "applied" THEN EvSt[e] ELSE st
        /\ graceOver' = IF out = "applied" THEN FALSE ELSE graceOver
        /\ trialOver' = IF out = "applied" /\ EvSt[e] = "trialing" THEN FALSE ELSE trialOver
        /\ expN' = IF out = "applied" THEN 0 ELSE expN
        /\ expAud' = IF out = "applied" THEN 0 ELSE expAud
        /\ expBy' = IF out = "applied" THEN None ELSE expBy
        /\ expDue' = IF out = "applied" THEN FALSE ELSE expDue
        /\ lastWh' = <<out, Locked, tie>>
  /\ UNCHANGED <<bmode, lastW>>

LifeAct ==
  \/ \E k \in Kinds : Write(k)
  \/ TrialTick \/ GraceTick \/ Sweep
  \/ \E e \in Events : Webhook(e)

InviteCheck(s) ==
  /\ ses[s] = "idle"
  /\ held = None
  /\ LET ok == ~locked /\ cnt["invites"] < cmax["invites"]
     IN /\ held' = IF ok THEN s ELSE held
        /\ ses' = IF ok THEN [ses EXCEPT ![s] = "ok"] ELSE ses
        /\ cnt' = cnt
        /\ last' = IF ok THEN NoT ELSE <<"invite", cnt["invites"], FALSE, Lim("invites"), locked, cnt'["invites"]>>
  /\ rdm' = NoT /\ chg' = NoT
  /\ UNCHANGED <<plan, locked, cmax, ceil, gCnt>>

InviteCommit(s) ==
  /\ ses[s] = "ok"
  /\ cnt' = [cnt EXCEPT !["invites"] = @ + 1]
  /\ ses' = [ses EXCEPT ![s] = "idle"]
  /\ held' = None
  /\ last' = <<"invite", cnt["invites"], TRUE, Lim("invites"), locked, cnt'["invites"]>>
  /\ rdm' = NoT /\ chg' = NoT
  /\ UNCHANGED <<plan, locked, cmax, ceil, gCnt>>

Redeem ==
  /\ held = None
  /\ cnt["invites"] > 0
  /\ LET ok == ~locked /\ cnt["contacts"] < cmax["contacts"]
     IN /\ cnt' = IF ok THEN [cnt EXCEPT !["contacts"] = @ + 1, !["invites"] = @ - 1] ELSE cnt
        /\ rdm' = <<cnt["invites"], cnt'["invites"], ok>>
        /\ last' = <<"redeem", cnt["contacts"], ok, Lim("contacts"), locked, cnt'["contacts"]>>
  /\ chg' = NoT
  /\ UNCHANGED <<plan, locked, cmax, ceil, gCnt, ses, held>>

CreateAgent(g) ==
  /\ g \notin agl \cup agr
  /\ LET ok == ~locked /\ cnt["agents"] < Cap(plan)
     IN /\ cnt' = IF ok THEN [cnt EXCEPT !["agents"] = @ + 1] ELSE cnt
        /\ agl' = IF ok THEN agl \cup {g} ELSE agl
        /\ last' = <<"agent", cnt["agents"], ok, Lim("agents"), locked, cnt'["agents"]>>
  /\ UNCHANGED <<plan, locked, agr, revAud>>

RevokeAgent(g) ==
  /\ g \in agl \cup agr
  /\ LET first == g \in agl
         ok    == TRUE
     IN /\ cnt' = IF ok /\ first THEN [cnt EXCEPT !["agents"] = @ - 1] ELSE cnt
        /\ agl' = IF ok THEN agl \ {g} ELSE agl
        /\ agr' = IF ok THEN agr \cup {g} ELSE agr
        /\ revAud' = IF ok /\ first THEN [revAud EXCEPT ![g] = @ + 1] ELSE revAud
        /\ last' = <<"revokeagent", cnt["agents"], ok, Lim("agents"), locked, cnt'["agents"]>>
  /\ UNCHANGED <<plan, locked>>

Revoke(d) ==
  /\ cnt[d] > 0
  /\ LET ok == TRUE
     IN /\ cnt' = IF ok THEN [cnt EXCEPT ![d] = @ - 1] ELSE cnt
        /\ last' = <<"revoke", cnt[d], ok, Lim(d), locked, cnt'[d]>>
  /\ rdm' = NoT /\ chg' = NoT
  /\ UNCHANGED <<plan, locked, cmax, ceil, gCnt, ses, held>>

ChangePlan(p) ==
  /\ held = None
  /\ p # plan
  /\ plan' = p
  /\ ceil' = [d \in CDims |-> Cap(p)]
  /\ cmax' = [d \in CDims |-> IF cmax[d] = ceil[d] THEN Cap(p) ELSE Min(cmax[d], Cap(p))]
  /\ chg' = <<cmax, ceil>>
  /\ rdm' = NoT
  /\ UNCHANGED <<locked, last, cnt, gCnt, ses, held>>

SetMax(d, v) ==
  /\ held = None
  /\ ~locked
  /\ v <= ceil[d]
  /\ cmax' = [cmax EXCEPT ![d] = v]
  /\ chg' = NoT /\ rdm' = NoT
  /\ UNCHANGED <<plan, locked, last, cnt, ceil, gCnt, ses, held>>

Flip ==
  /\ held = None
  /\ locked' = ~locked
  /\ UNCHANGED <<plan, last, conVars, agtVars, stoVars, useVars>>

ConAct ==
  \/ \E s \in Sess : InviteCheck(s) \/ InviteCommit(s)
  \/ Redeem
  \/ \E d \in CDims : Revoke(d)
  \/ \E p \in Plans : ChangePlan(p)
  \/ \E d \in CDims, v \in 0..CapTeam : SetMax(d, v)
  \/ Flip

AgtAct ==
  \/ \E g \in AgentIds : CreateAgent(g) \/ RevokeAgent(g)
  \/ Flip

Preflight(k) ==
  /\ k \in Uploads \ (sk \cup pre)
  /\ LET ok == ~locked /\ scnt + 1 <= Cap(plan)
     IN /\ pre' = IF ok THEN pre \cup {k} ELSE pre
        /\ last' = <<"preflight", scnt, ok, Cap(plan), locked, scnt>>
  /\ UNCHANGED <<locked, sk, xreq, purged, scnt>>

Publish(k) ==
  /\ k \in pre \ sk
  /\ LET ok == ~locked /\ scnt + 1 <= Cap(plan)
     IN /\ sk' = IF ok THEN sk \cup {k} ELSE sk
        /\ scnt' = IF ok THEN scnt + 1 ELSE scnt
        /\ pre' = pre \ {k}
        /\ last' = <<"publish", scnt, ok, Cap(plan), locked, scnt'>>
  /\ UNCHANGED <<locked, xreq, purged>>

ExportRequest ==
  /\ "x1" \notin xreq \cup sk
  /\ LET ok == ~locked /\ scnt < Cap(plan)
     IN /\ xreq' = IF ok THEN {"x1"} ELSE xreq
        /\ last' = <<"xrequest", scnt, ok, Cap(plan), locked, scnt>>
  /\ UNCHANGED <<locked, sk, pre, purged, scnt>>

ExportPublish ==
  /\ "x1" \in xreq \ sk
  /\ LET ok == TRUE
     IN /\ sk' = IF ok THEN sk \cup {"x1"} ELSE sk
        /\ scnt' = IF ok THEN scnt + 1 ELSE scnt
        /\ xreq' = IF ok THEN {} ELSE xreq
        /\ last' = <<"export", scnt, ok, Cap(plan), locked, scnt'>>
  /\ UNCHANGED <<locked, pre, purged>>

StoreReplay(k) ==
  /\ k \in sk
  /\ scnt' = scnt
  /\ last' = <<"replay", scnt, TRUE, Cap(plan), locked, scnt'>>
  /\ UNCHANGED <<locked, sk, pre, xreq, purged>>

RevokeArt(k) ==
  /\ k \in sk \ purged
  /\ scnt' = scnt
  /\ last' = <<"revoke", scnt, TRUE, Cap(plan), locked, scnt'>>
  /\ UNCHANGED <<locked, sk, pre, xreq, purged>>

Purge(k) ==
  /\ k \in sk \ purged
  /\ purged' = purged \cup {k}
  /\ scnt' = scnt - 1
  /\ last' = <<"purge", scnt, TRUE, Cap(plan), locked, scnt'>>
  /\ UNCHANGED <<locked, sk, pre, xreq>>

StoAct ==
  \/ \E k \in Uploads : Preflight(k) \/ Publish(k)
  \/ ExportRequest \/ ExportPublish
  \/ \E k \in SKeys : StoreReplay(k) \/ RevokeArt(k) \/ Purge(k)
  \/ Flip

PostMessage(k) ==
  /\ LET dup == k \in mk
         ok  == dup \/ (~locked /\ mcnt < Cap(plan))
     IN /\ mk' = IF ok THEN mk \cup {k} ELSE mk
        /\ mmonth' = IF ok /\ ~dup THEN mmonth \cup {k} ELSE mmonth
        /\ mcnt' = IF ok /\ ~dup THEN mcnt + 1 ELSE mcnt
        /\ last' = <<IF dup THEN "replay" ELSE "append", mcnt, ok, Cap(plan), locked, mcnt'>>
  /\ UNCHANGED <<locked, tcnt, inflight, rolled, tspent, atRoll>>

Cancel ==
  /\ "c1" \notin mk
  /\ LET ok == TRUE
     IN /\ mk' = IF ok THEN mk \cup {"c1"} ELSE mk
        /\ mmonth' = IF ok THEN mmonth \cup {"c1"} ELSE mmonth
        /\ mcnt' = IF ok THEN mcnt + 1 ELSE mcnt
        /\ last' = <<"cancel", mcnt, ok, Cap(plan), locked, mcnt'>>
  /\ UNCHANGED <<locked, tcnt, inflight, rolled, tspent, atRoll>>

Find ==
  /\ inflight < MaxFly
  /\ LET ok == ~locked /\ tcnt < Cap(plan)
     IN /\ inflight' = IF ok THEN inflight + 1 ELSE inflight
        /\ last' = <<"find", tcnt, ok, Cap(plan), locked, tcnt>>
  /\ UNCHANGED <<locked, mk, mmonth, mcnt, tcnt, rolled, tspent, atRoll>>

Record(n) ==
  /\ inflight > 0
  /\ tspent' = tspent + n
  /\ LET ok == TRUE
     IN /\ tcnt' = IF ok THEN tcnt + n ELSE tcnt
        /\ inflight' = inflight - 1
        /\ last' = <<"record", tcnt, ok, Cap(plan), locked, tcnt'>>
  /\ UNCHANGED <<locked, mk, mmonth, mcnt, rolled, atRoll>>

MonthRoll ==
  /\ ~rolled
  /\ rolled' = TRUE
  /\ tspent' = 0
  /\ mmonth' = {}
  /\ mcnt' = 0
  /\ tcnt' = 0
  /\ atRoll' = <<mcnt', tcnt'>>
  /\ UNCHANGED <<locked, last, mk, inflight>>

UseAct ==
  \/ \E k \in MKeys : PostMessage(k)
  \/ Cancel \/ Find \/ MonthRoll
  \/ \E n \in 1..MaxSpend : Record(n)
  \/ Flip

Event(e) ==
  CASE e = "lazyExpired"         -> lastW' # NoT /\ lastW'[1] = "mutate" /\ ~lastW'[2] /\ st = "trialing"
    [] e = "sweptExpired"        -> expBy = None /\ expBy' = "sweep"
    [] e = "graceSwept"          -> st = "past_due" /\ st' = "expired" /\ expBy' = "sweep"
    [] e = "webhookExpired"      -> lastWh' # NoT /\ lastWh'[1] = "applied" /\ st' = "expired"
    [] e = "staleDropped"        -> lastWh' # NoT /\ lastWh'[1] = "stale" /\ ~lastWh'[3]
    [] e = "tieStale"            -> lastWh' # NoT /\ lastWh'[1] = "stale" /\ lastWh'[3]
    [] e = "duplicateIgnored"    -> lastWh' # NoT /\ lastWh'[1] = "duplicate"
    [] e = "recovered"           -> lastWh' # NoT /\ lastWh'[1] = "applied" /\ lastWh'[2] /\ st' = "active"
    [] e = "graceLocked"         -> lastW' # NoT /\ lastW'[1] = "mutate" /\ ~lastW'[2] /\ st = "past_due"
    [] e = "canceledLocked"      -> lastW' # NoT /\ lastW'[1] = "mutate" /\ ~lastW'[2] /\ st = "canceled"
    [] e = "readWhileLocked"     -> lastW' # NoT /\ lastW'[1] = "read" /\ lastW'[2] /\ lastW'[3]
    [] e = "revokeWhileLocked"   -> lastW' # NoT /\ lastW'[1] = "revoke" /\ lastW'[2] /\ lastW'[3]
    [] e = "auditWhileLocked"    -> lastW' # NoT /\ lastW'[1] = "audit" /\ lastW'[2] /\ lastW'[3]
    [] e = "replaced"            -> lastWh' # NoT /\ lastWh'[1] = "applied" /\ cur # None /\ cur' # cur
    [] e = "lateDeleteIgnored"   -> rows["e6"] = "none" /\ rows'["e6"] = "ignored" /\ cur' = "s2"
    [] e = "dupAfterReplace"     -> lastWh' # NoT /\ lastWh'[1] = "duplicate" /\ retired # {}
    [] e = "inviteCapped"        -> last' # NoT /\ last'[1] = "invite" /\ ~last'[3] /\ ~last'[5]
    [] e = "contactCapped"       -> last' # NoT /\ last'[1] = "redeem" /\ ~last'[3] /\ ~last'[5]
    [] e = "guestFullRedeemed"   -> last' # NoT /\ last'[1] = "redeem" /\ last'[3] /\ gCnt = CapTeam
    [] e = "agentCapped"         -> last' # NoT /\ last'[1] = "agent" /\ ~last'[3] /\ ~last'[5]
    [] e = "downgradeClamped"    -> plan' # plan /\ \E d \in CDims : cmax'[d] < cmax[d]
    [] e = "overCapKept"         -> plan' # plan /\ cnt["contacts"] > cmax'["contacts"]
    [] e = "connectRevokeLocked" -> last' # NoT /\ last'[1] = "revoke" /\ last'[3] /\ last'[5]
    [] e = "agentRevokeLocked"   -> last' # NoT /\ last'[1] = "revokeagent" /\ last'[3] /\ last'[5]
                                      /\ last'[6] < last'[2]
    [] e = "agentRevokeRepeat"   -> last' # NoT /\ last'[1] = "revokeagent" /\ last'[6] = last'[2]
    [] e = "slotReused"          -> last' # NoT /\ last'[1] = "agent" /\ last'[3] /\ agr # {}
                                      /\ Cardinality(agl' \cup agr) > Cap(plan)
    [] e = "raceRefused"         -> last' # NoT /\ last'[1] = "publish" /\ ~last'[3] /\ ~last'[5] /\ pre' # pre
    [] e = "exportCharged"       -> "x1" \in sk' \ sk /\ scnt >= Cap(plan)
    [] e = "revokedCounted"      -> last' # NoT /\ last'[1] = "revoke" /\ last'[6] = last'[2]
    [] e = "purgeReleased"       -> purged' # purged
    [] e = "messageCapped"       -> last' # NoT /\ last'[1] = "append" /\ ~last'[3] /\ ~last'[5]
    [] e = "replayWhileLocked"   -> last' # NoT /\ last'[1] = "replay" /\ last'[3] /\ last'[5]
    [] e = "cancelWhileLocked"   -> last' # NoT /\ last'[1] = "cancel" /\ last'[3] /\ last'[5]
    [] e = "tokensOvershoot"     -> last' # NoT /\ last'[1] = "record" /\ last'[6] > last'[4] + MaxSpend
    [] e = "tokensRefused"       -> last' # NoT /\ last'[1] = "find" /\ ~last'[3] /\ ~last'[5]
    [] OTHER                     -> ~rolled /\ rolled' /\ mcnt > 0 /\ tcnt > 0

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed # None /\ Event(armed) THEN hit \cup {armed} ELSE hit

Arm(w) ==
  /\ w \in {}
  /\ w \in ModeProbes[mode]
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, lifeVars, plan, locked, last, conVars, agtVars, stoVars, useVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ mode = "life" /\ LifeAct /\ UNCHANGED <<mode, plan, locked, last, conVars, agtVars, stoVars, useVars>> /\ Trace
  \/ mode = "connect" /\ ConAct /\ UNCHANGED <<mode, lifeVars, agtVars, stoVars, useVars>> /\ Trace
  \/ mode = "agents" /\ AgtAct
     /\ UNCHANGED <<mode, lifeVars, plan, cmax, ceil, gCnt, ses, held, rdm, chg, stoVars, useVars>> /\ Trace
  \/ mode = "store" /\ StoAct /\ UNCHANGED <<mode, lifeVars, plan, conVars, agtVars, useVars>> /\ Trace
  \/ mode = "usage" /\ UseAct /\ UNCHANGED <<mode, lifeVars, plan, conVars, agtVars, stoVars>> /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

LockedRefusesMutation   == lastW # NoT /\ lastW[1] = "mutate" /\ lastW[3] => ~lastW[2]
UnlockedAdmitsMutation  == lastW # NoT /\ lastW[1] = "mutate" /\ ~lastW[3] => lastW[2]
LockAllowsNonMutating   == lastW # NoT /\ lastW[1] # "mutate" => lastW[2]
ExpiryOnce              == expN <= 1
ExpiryHasCause          == st = "expired" =>
                             \/ expBy = "sweep" /\ expDue
                             \/ expBy = None /\ lastE # None /\ EvSt[lastE] = "expired"
ExpiryAudited           == expAud = expN
GraceOnlyPastDue        == graceOver => st = "past_due"
LedgerOutcomeAccurate   == \A e \in Events : (rows[e] = "applied") = (e \in appl)
RetiredNeverCurrent     == cur \notin retired
CurrentIsNewestSub      == \A e \in Events : rows[e] # "none" => cur # None /\ SubC[Sub[e]] <= SubC[cur]
SupersededRetired       == \A e \in Events : rows[e] # "none" /\ Sub[e] # cur => Sub[e] \in retired
StatusFollowsNewest     == lastE # None => Sub[lastE] = cur /\ (st = EvSt[lastE] \/ (st = "expired" /\ expBy = "sweep"))
NewestWins              == LastTs = Newest
TieKeepsHighest         == \A e \in Events : rows[e] # "none" /\ Sub[e] = cur /\ Ts[e] = LastTs => Rank[EvSt[e]] <= Rank[st]
WebhookAuditOnce        == \A e \in Events : aud[e] <= 1
WebhookAudited          == \A e \in Events : (aud[e] > 0) = (rows[e] # "none")
WebhookIgnoresLock      == lastWh # NoT => lastWh[1] # "refused"

AdmitBelowLimit         == last # NoT /\ last[3] /\ last[1] \in Admits => last[2] < last[4]
AdmitOnlyWritable       == last # NoT /\ last[3] /\ last[1] \in Admits => ~last[5]
RefuseOnlyForCause      == last # NoT /\ ~last[3] /\ last[1] \in Admits => last[5] \/ last[2] >= last[4]
AllowedNeverRefused     == last # NoT /\ last[1] \in Allowed => last[3]
AdmitChargesOnce        == last # NoT /\ last[1] \in Admits =>
                             last[6] = last[2] + (IF last[3] /\ last[1] \in Charges THEN 1 ELSE 0)
InvitationConsumedOnRedeem == rdm # NoT => rdm[2] = rdm[1] - (IF rdm[3] THEN 1 ELSE 0)
RevokedNeverLive        == agl \cap agr = {}
AgentCountMatchesLive   == cnt["agents"] = Cardinality(agl)
RevokeAuditOnce         == \A g \in AgentIds : revAud[g] = IF g \in agr THEN 1 ELSE 0
CeilingIsPlanCap        == \A d \in CDims : ceil[d] = Cap(plan)
MaxWithinCeiling        == \A d \in CDims : cmax[d] <= ceil[d]
PlanChangePreservesLowerMax == chg # NoT => \A d \in CDims :
                             chg[1][d] < chg[2][d] => cmax[d] = Min(chg[1][d], Cap(plan))
StorageMatchesUndeleted == scnt = Cardinality(sk \ purged)
MessagesCountMonth      == mcnt = Cardinality(mmonth)
UsageResetsOnUtcMonthRoll == atRoll # NoT => atRoll = <<0, 0>>
TokenCounterMatchesSpend == tcnt = tspent
TokensOvershootBounded  == tcnt < Cap(plan) + MaxFly * MaxSpend

Witness(w)                 == armed # w \/ w \notin hit
WitnessLazyExpired         == Witness("lazyExpired")
WitnessSweptExpired        == Witness("sweptExpired")
WitnessGraceSwept          == Witness("graceSwept")
WitnessWebhookExpired      == Witness("webhookExpired")
WitnessStaleDropped        == Witness("staleDropped")
WitnessTieStale            == Witness("tieStale")
WitnessDuplicateIgnored    == Witness("duplicateIgnored")
WitnessRecovered           == Witness("recovered")
WitnessGraceLocked         == Witness("graceLocked")
WitnessCanceledLocked      == Witness("canceledLocked")
WitnessReadWhileLocked     == Witness("readWhileLocked")
WitnessRevokeWhileLocked   == Witness("revokeWhileLocked")
WitnessAuditWhileLocked    == Witness("auditWhileLocked")
WitnessReplaced            == Witness("replaced")
WitnessLateDeleteIgnored   == Witness("lateDeleteIgnored")
WitnessDupAfterReplace     == Witness("dupAfterReplace")
WitnessInviteCapped        == Witness("inviteCapped")
WitnessContactCapped       == Witness("contactCapped")
WitnessGuestFullRedeemed   == Witness("guestFullRedeemed")
WitnessAgentCapped         == Witness("agentCapped")
WitnessDowngradeClamped    == Witness("downgradeClamped")
WitnessOverCapKept         == Witness("overCapKept")
WitnessConnectRevokeLocked == Witness("connectRevokeLocked")
WitnessAgentRevokeLocked   == Witness("agentRevokeLocked")
WitnessAgentRevokeRepeat   == Witness("agentRevokeRepeat")
WitnessSlotReused          == Witness("slotReused")
WitnessRaceRefused         == Witness("raceRefused")
WitnessExportCharged       == Witness("exportCharged")
WitnessRevokedCounted      == Witness("revokedCounted")
WitnessPurgeReleased       == Witness("purgeReleased")
WitnessMessageCapped       == Witness("messageCapped")
WitnessReplayWhileLocked   == Witness("replayWhileLocked")
WitnessCancelWhileLocked   == Witness("cancelWhileLocked")
WitnessTokensOvershoot     == Witness("tokensOvershoot")
WitnessTokensRefused       == Witness("tokensRefused")
WitnessMonthReset          == Witness("monthReset")
=============================================================================
