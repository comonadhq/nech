---------------------------- MODULE B24OperationsResilience ----------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS MaxNow

None      == "none"
NoT       == <<>>
Modes     == {"ready", "ai", "av", "limit", "restore", "fly"}

Checks    == {"db", "realtime", "storage"}
MaxIn     == 2

Callers   == {"c1", "c2"}
Thr       == 2
Cool      == 2
CbStates  == {"closed", "open", "half_open"}
AiOuts    == {"ok", "fallback", "error"}
AiCodes   == {"none", "provider_error"}

Kinds     == {"eicar", "clean", "infected"}
Boots     == {"no", "remote", "local", "refused"}
VStates   == {"pending", "clean", "quarantined", "scan_failed"}
Verdicts  == {"none", "clean", "infected", "transient", "malformed"}
MaxAtt    == 2
Remote(k) == IF k = "infected" THEN {"infected", "transient", "malformed"}
             ELSE {"clean", "transient", "malformed"}

Mach      == {"m1", "m2"}
Lim       == 2
LocLim    == 1
Paths     == {"redis", "local"}
RStat     == {"up", "down", "slow"}

Vers      == {"v1", "v2", "v3"}
RStates   == {"pending", "clean", "scan_failed"}
RInit     == [v \in Vers |-> IF v = "v3" THEN "pending" ELSE "clean"]
Blobs     == {"v1", "v2", "v3", "x1", "o1", "o2"}
Ref       == {"v1", "v2", "v3", "x1"}
Grace     == 2
Used      == Cardinality(Vers)
RunKinds  == {"dry", "apply"}
Scopes    == {"one", "all"}
Stores    == {{"v1", "o1", "o2"} \cup X \cup Y : X \in SUBSET {"x1"}, Y \in SUBSET {"v3"}}

Toks      == {"own", "tampered", "legacy"}
SessOf    == [t \in Toks |-> IF t = "legacy" THEN "s0" ELSE "s1"]
Owner     == [t \in Toks |-> CASE t = "own" -> "m1" [] t = "tampered" -> "m2" [] OTHER -> None]
MacOk     == [t \in Toks |-> t # "tampered"]
FOuts     == {"exec", "replay", "reject"}

Probes    == {"readyOk", "readyDown", "readyDraining", "drainRefused", "drainedExit", "drainDeadline",
              "aiOpened", "aiShortCircuit", "aiProbeBusy", "aiRecovered", "aiReopened",
              "avRemoteClean", "avPrescreen", "avRemoteInfected", "avRetried", "avRetryExhausted",
              "avMalformed", "avBootRefused", "avLocalOptIn",
              "limCrossMachine", "limFallback", "limFallbackLimited", "limRecovered", "limSlowFallback",
              "dryPlanned", "applyFixed", "applyRepeat", "youngKept", "oldDeleted", "liveLeaseKept",
              "unrecoverableReported", "deferredKept", "boundaryDeleted", "boundaryDryKept", "deliveryDeferred",
              "scopeDeferred", "exportReclaimed",
              "flyLocal", "flyReplayed", "flyTampered", "flyLegacy", "flyMissing", "flyLoopRefused"}

ModeProbes == [m \in Modes |->
  CASE m = "ready"   -> {"readyOk", "readyDown", "readyDraining", "drainRefused", "drainedExit", "drainDeadline"}
    [] m = "ai"      -> {"aiOpened", "aiShortCircuit", "aiProbeBusy", "aiRecovered", "aiReopened"}
    [] m = "av"      -> {"avRemoteClean", "avPrescreen", "avRemoteInfected", "avRetried", "avRetryExhausted",
                         "avMalformed", "avBootRefused", "avLocalOptIn"}
    [] m = "limit"   -> {"limCrossMachine", "limFallback", "limFallbackLimited", "limRecovered", "limSlowFallback"}
    [] m = "restore" -> {"dryPlanned", "applyFixed", "applyRepeat", "youngKept", "oldDeleted", "liveLeaseKept",
                         "unrecoverableReported", "deferredKept", "boundaryDeleted", "boundaryDryKept",
                         "deliveryDeferred", "scopeDeferred", "exportReclaimed"}
    [] OTHER         -> {"flyLocal", "flyReplayed", "flyTampered", "flyLegacy", "flyMissing", "flyLoopRefused"}]

VARIABLES mode, now,
          up, drain, late, acc, done, exited, sawIn, lastRy, lastAc, lastH, lastFin,
          cb, fails, openAt, prov, probe, lastAi, tripAt, lastHo,
          kind, prod, url, optIn, boot, vst, att, egress, lastSc, lastDl,
          rup, shared, local, allowW, per, outW, lastL,
          rst, vdue, lexp, lst, dexp, dst, scope, wexp, wst, store, sinit, age, cnt, settled, lastRun, expRun,
          flyOn, sess, pend, lastF, qArr,
          armed, hit

rdyVars == <<up, drain, late, acc, done, exited, sawIn, lastRy, lastAc, lastH, lastFin>>
aiVars  == <<cb, fails, openAt, prov, probe, lastAi, tripAt, lastHo>>
avVars  == <<kind, prod, url, optIn, boot, vst, att, egress, lastSc, lastDl>>
limVars == <<rup, shared, local, allowW, per, outW, lastL>>
resVars == <<rst, vdue, lexp, lst, dexp, dst, scope, wexp, wst, store, sinit, age, cnt, settled, lastRun, expRun>>
flyVars == <<flyOn, sess, pend, lastF, qArr>>
vars    == <<mode, now, rdyVars, aiVars, avVars, limVars, resVars, flyVars, armed, hit>>

TypeOK ==
  /\ mode \in Modes /\ now \in 0..MaxNow
  /\ up \in [Checks -> BOOLEAN] /\ drain \in BOOLEAN /\ late \in BOOLEAN
  /\ acc \in 0..MaxIn /\ done \in 0..acc /\ lastFin \in {NoT} \cup (BOOLEAN \X (0..MaxIn))
  /\ exited \in BOOLEAN /\ sawIn \in BOOLEAN
  /\ lastRy \in {NoT} \cup ({200, 503} \X BOOLEAN \X BOOLEAN)
  /\ lastAc \in {NoT} \cup (BOOLEAN \X BOOLEAN)
  /\ lastH \in {0, 200, 503}
  /\ cb \in CbStates /\ fails \in 0..Thr /\ openAt \in 0..MaxNow /\ prov \in BOOLEAN
  /\ probe \in [Callers -> BOOLEAN]
  /\ lastAi \in {NoT} \cup (CbStates \X BOOLEAN \X BOOLEAN \X AiOuts \X AiCodes)
  /\ tripAt \in 0..MaxNow /\ lastHo \in {NoT} \cup (CbStates \X (0..MaxNow))
  /\ kind \in Kinds /\ prod \in BOOLEAN /\ url \in BOOLEAN /\ optIn \in BOOLEAN /\ boot \in Boots
  /\ vst \in VStates /\ att \in 0..MaxAtt /\ egress \in BOOLEAN
  /\ lastSc \in {NoT} \cup (Boots \X BOOLEAN \X Verdicts \X VStates)
  /\ lastDl \in {NoT} \cup (VStates \X BOOLEAN)
  /\ rup \in BOOLEAN /\ shared \in 0..(Lim + 1) /\ local \in [Mach -> 0..(LocLim + 1)]
  /\ allowW \in 0..8 /\ per \in [Mach -> 0..8] /\ outW \in BOOLEAN
  /\ lastL \in {NoT} \cup (Mach \X Paths \X {200, 429, 503} \X BOOLEAN \X RStat)
  /\ rst \in [Vers -> RStates] /\ vdue \in BOOLEAN /\ lexp \in BOOLEAN /\ lst \in {"held", "cleared"}
  /\ dexp \in BOOLEAN /\ dst \in {"held", "cleared"} /\ scope \in Scopes /\ wexp \in BOOLEAN
  /\ wst \in {"held", "cleared"}
  /\ store \subseteq Blobs /\ sinit \subseteq Blobs /\ age \in [Blobs -> 0..(Grace + MaxNow)]
  /\ cnt \in 0..Used /\ settled \in BOOLEAN
  /\ lastRun \in {NoT} \cup (RunKinds \X (0..8) \X BOOLEAN \X BOOLEAN \X (0..2) \X (0..1) \X (0..Cardinality(Blobs))
                           \X (0..1) \X (0..Cardinality(Vers)) \X SUBSET Blobs)
  /\ expRun \in {NoT} \cup ((0..1) \X (0..1) \X (0..Cardinality(Vers)))
  /\ flyOn \in BOOLEAN /\ sess \in [Mach -> SUBSET {"s0", "s1"}]
  /\ pend \in {NoT} \cup (Toks \X Mach)
  /\ lastF \in {NoT} \cup (Mach \X Toks \X FOuts \X Mach \X (0..2))
  /\ qArr \in {NoT} \cup (Toks \X Mach)
  /\ armed \in {None} \cup Probes /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes /\ now = 0
  /\ up = [c \in Checks |-> TRUE] /\ drain = FALSE /\ late = FALSE /\ acc = 0 /\ done = 0 /\ exited = FALSE
  /\ sawIn = FALSE /\ lastRy = NoT /\ lastAc = NoT /\ lastH = 0 /\ lastFin = NoT
  /\ cb = "closed" /\ fails = 0 /\ openAt = 0
  /\ prov \in (IF mode = "ai" THEN BOOLEAN ELSE {TRUE})
  /\ probe = [c \in Callers |-> FALSE] /\ lastAi = NoT /\ tripAt = 0 /\ lastHo = NoT
  /\ kind \in (IF mode = "av" THEN Kinds ELSE {"clean"})
  /\ prod \in (IF mode = "av" THEN BOOLEAN ELSE {TRUE})
  /\ url \in (IF mode = "av" THEN BOOLEAN ELSE {TRUE})
  /\ optIn \in (IF mode = "av" THEN BOOLEAN ELSE {FALSE})
  /\ boot = "no" /\ vst = "pending" /\ att = 0 /\ egress = FALSE /\ lastSc = NoT /\ lastDl = NoT
  /\ rup = TRUE /\ shared = 0 /\ local = [m \in Mach |-> 0] /\ allowW = 0 /\ per = [m \in Mach |-> 0]
  /\ outW = FALSE /\ lastL = NoT
  /\ rst = RInit
  /\ vdue \in (IF mode = "restore" THEN BOOLEAN ELSE {TRUE})
  /\ lexp \in (IF mode = "restore" THEN BOOLEAN ELSE {FALSE}) /\ lst = "held"
  /\ dexp \in (IF mode = "restore" THEN BOOLEAN ELSE {FALSE}) /\ dst = "held"
  /\ scope \in (IF mode = "restore" THEN Scopes ELSE {"all"})
  /\ wexp \in (IF mode = "restore" THEN BOOLEAN ELSE {FALSE}) /\ wst = "held"
  /\ store \in (IF mode = "restore" THEN Stores ELSE {Blobs})
  /\ sinit = store
  /\ age = [b \in Blobs |-> IF b = "o1" THEN Grace ELSE 0]
  /\ cnt \in (IF mode = "restore" THEN 1..Used ELSE {Used})
  /\ settled = FALSE /\ lastRun = NoT /\ expRun = NoT
  /\ flyOn \in (IF mode = "fly" THEN BOOLEAN ELSE {FALSE})
  /\ sess = [m \in Mach |-> IF m = "m1" THEN {"s0", "s1"} ELSE {}]
  /\ pend = NoT /\ lastF = NoT /\ qArr = NoT
  /\ armed = None /\ hit = {}

Fault(c) ==
  /\ ~exited
  /\ up' = [up EXCEPT ![c] = ~up[c]]
  /\ UNCHANGED <<drain, late, acc, done, exited, sawIn, lastRy, lastAc, lastH>>

Begin ==
  /\ ~exited /\ acc < MaxIn
  /\ UNCHANGED <<up, drain, late, done, exited, sawIn, lastRy, lastH>>
  /\ LET ok == ~drain IN
     /\ acc' = IF ok THEN acc + 1 ELSE acc
     /\ lastAc' = <<acc' > acc, drain>>

Finish ==
  /\ done < acc
  /\ done' = done + 1
  /\ UNCHANGED <<up, drain, late, acc, exited, sawIn, lastRy, lastAc, lastH>>

Sigterm ==
  /\ ~drain
  /\ drain' = TRUE /\ sawIn' = (acc > done)
  /\ UNCHANGED <<up, late, acc, done, exited, lastRy, lastAc, lastH>>

DrainLate ==
  /\ drain /\ ~late /\ ~exited
  /\ late' = TRUE
  /\ UNCHANGED <<up, drain, acc, done, exited, sawIn, lastRy, lastAc, lastH>>

Exit ==
  /\ drain /\ (acc = done \/ late) /\ ~exited
  /\ exited' = TRUE
  /\ UNCHANGED <<up, drain, late, acc, done, sawIn, lastRy, lastAc, lastH>>

Probe ==
  /\ ~exited
  /\ UNCHANGED <<up, drain, late, acc, done, exited, sawIn, lastAc, lastH>>
  /\ LET allUp == \A c \in Checks : up[c]
         ok    == allUp /\ ~drain
     IN lastRy' = <<IF ok THEN 200 ELSE 503, allUp, drain>>

Health ==
  /\ ~exited
  /\ lastH' = 200
  /\ UNCHANGED <<up, drain, late, acc, done, exited, sawIn, lastRy, lastAc>>

RdyAct ==
  \/ \E c \in Checks : Fault(c)
  \/ Begin \/ Sigterm \/ DrainLate \/ Exit \/ Probe \/ Health

RdyGhost(f) ==
  /\ lastFin' = <<f, done' - done>>

CallClosed(c) ==
  /\ cb = "closed" /\ ~probe[c]
  /\ UNCHANGED <<now, probe, prov>>
  /\ LET trip == ~prov /\ fails + 1 >= Thr IN
     /\ fails' = IF prov THEN 0 ELSE IF fails < Thr THEN fails + 1 ELSE Thr
     /\ cb' = IF trip THEN "open" ELSE "closed"
     /\ openAt' = IF trip THEN now ELSE openAt
     /\ lastAi' = <<"closed", FALSE, TRUE, IF prov THEN "ok" ELSE "fallback", IF prov THEN "none" ELSE "provider_error">>

CallOpen(c) ==
  /\ cb = "open" /\ ~probe[c]
  /\ UNCHANGED <<now, fails, openAt, prov>>
  /\ LET cooled == now - openAt >= Cool IN
     /\ cb' = IF cooled THEN "half_open" ELSE "open"
     /\ probe' = IF cooled THEN [probe EXCEPT ![c] = TRUE] ELSE probe
     /\ lastAi' = IF cooled THEN lastAi ELSE <<"open", FALSE, FALSE, "fallback", "provider_error">>

CallBusy(c) ==
  /\ cb = "half_open" /\ ~probe[c]
  /\ UNCHANGED <<now, cb, fails, openAt, prov>>
  /\ probe' = probe
  /\ lastAi' = <<"half_open", FALSE, FALSE, "fallback", "provider_error">>

ProbeDone(c) ==
  /\ probe[c]
  /\ UNCHANGED <<now, prov>>
  /\ probe' = [probe EXCEPT ![c] = FALSE]
  /\ cb' = IF prov THEN "closed" ELSE "open"
  /\ fails' = IF prov THEN 0 ELSE Thr
  /\ openAt' = IF prov THEN openAt ELSE now
  /\ lastAi' = <<"half_open", TRUE, TRUE, IF prov THEN "ok" ELSE "fallback", IF prov THEN "none" ELSE "provider_error">>

ProvFlip ==
  /\ prov' = ~prov
  /\ UNCHANGED <<now, cb, fails, openAt, probe, lastAi>>

TickAi ==
  /\ now < MaxNow
  /\ now' = now + 1
  /\ UNCHANGED <<cb, fails, openAt, prov, probe, lastAi>>

AiAct ==
  \/ \E c \in Callers : CallClosed(c) \/ CallOpen(c) \/ CallBusy(c) \/ ProbeDone(c)
  \/ ProvFlip \/ TickAi

AiGhost ==
  /\ tripAt' = IF cb' = "open" /\ cb # "open" THEN now ELSE tripAt
  /\ lastHo' = IF cb = "open" /\ cb' # "open" THEN <<cb', now - tripAt>> ELSE lastHo

Boot ==
  /\ boot = "no"
  /\ UNCHANGED <<kind, prod, url, optIn, vst, att, egress, lastSc, lastDl>>
  /\ boot' = IF url THEN "remote" ELSE IF ~prod /\ optIn THEN "local" ELSE "refused"

Prescreen ==
  /\ boot \in {"remote", "local"} /\ vst = "pending" /\ kind = "eicar"
  /\ UNCHANGED <<kind, prod, url, optIn, boot, att, egress, lastDl>>
  /\ vst' = "quarantined"
  /\ lastSc' = <<boot, TRUE, "none", "quarantined">>

ScanLocal ==
  /\ boot = "local" /\ vst = "pending" /\ kind # "eicar"
  /\ UNCHANGED <<kind, prod, url, optIn, boot, att, egress, lastDl>>
  /\ vst' = "clean"
  /\ lastSc' = <<boot, FALSE, "none", "clean">>

ScanRemote(r) ==
  /\ boot = "remote" /\ vst = "pending" /\ kind # "eicar" /\ r \in Remote(kind)
  /\ UNCHANGED <<kind, prod, url, optIn, boot, lastDl>>
  /\ egress' = TRUE
  /\ att' = IF r = "transient" THEN att + 1 ELSE att
  /\ vst' = CASE r = "clean"     -> "clean"
              [] r = "infected"  -> "quarantined"
              [] r = "transient" -> (IF att + 1 >= MaxAtt THEN "scan_failed" ELSE "pending")
              [] OTHER           -> "scan_failed"
  /\ lastSc' = <<boot, FALSE, r, vst'>>

Download ==
  /\ boot # "no"
  /\ UNCHANGED <<kind, prod, url, optIn, boot, vst, att, egress, lastSc>>
  /\ lastDl' = <<vst, vst = "clean">>

AvAct ==
  \/ Boot \/ Prescreen \/ ScanLocal \/ Download
  \/ \E r \in Verdicts : ScanRemote(r)

HitShared(m) ==
  /\ rup
  /\ UNCHANGED <<rup, local, outW>>
  /\ LET ok == shared < Lim IN
     /\ shared' = IF ok THEN shared + 1 ELSE shared
     /\ allowW' = IF ok THEN allowW + 1 ELSE allowW
     /\ per' = IF ok THEN [per EXCEPT ![m] = per[m] + 1] ELSE per
     /\ lastL' = <<m, "redis", IF ok THEN 200 ELSE 429, ~ok, IF rup THEN "up" ELSE "down">>

HitLocal(m) ==
  /\ ~rup
  /\ UNCHANGED <<rup, shared, outW>>
  /\ LET ok == local[m] < LocLim IN
     /\ local' = IF ok THEN [local EXCEPT ![m] = local[m] + 1] ELSE local
     /\ allowW' = IF ok THEN allowW + 1 ELSE allowW
     /\ per' = IF ok THEN [per EXCEPT ![m] = per[m] + 1] ELSE per
     /\ lastL' = <<m, "local", IF ok THEN 200 ELSE 429, ~ok, IF rup THEN "up" ELSE "down">>

HitSlow(m) ==
  /\ rup
  /\ UNCHANGED <<rup>>
  /\ LET ok == local[m] < LocLim IN
     /\ shared' = IF shared <= Lim THEN shared + 1 ELSE shared
     /\ local' = IF ok THEN [local EXCEPT ![m] = local[m] + 1] ELSE local
     /\ allowW' = IF ok THEN allowW + 1 ELSE allowW
     /\ per' = IF ok THEN [per EXCEPT ![m] = per[m] + 1] ELSE per
     /\ outW' = TRUE
     /\ lastL' = <<m, "local", IF ok THEN 200 ELSE 429, ~ok, "slow">>

Window ==
  /\ allowW > 0
  /\ UNCHANGED <<rup, lastL>>
  /\ shared' = 0 /\ local' = [m \in Mach |-> 0] /\ allowW' = 0 /\ per' = [m \in Mach |-> 0]
  /\ outW' = ~rup

RedisFlip ==
  /\ UNCHANGED <<shared, local, allowW, per, lastL>>
  /\ rup' = ~rup
  /\ outW' = (outW \/ rup)

LimAct ==
  \/ \E m \in Mach : HitShared(m) \/ HitLocal(m) \/ HitSlow(m)
  \/ Window \/ RedisFlip

Run(k) ==
  /\ UNCHANGED <<now, vdue, lexp, dexp, scope, wexp, sinit, age>>
  /\ LET fixV   == {v \in Vers : rst[v] = "pending" /\ v \notin store /\ vdue}
         fixL   == lexp /\ lst = "held"
         fixW   == scope = "all" /\ wexp /\ wst = "held"
         fixO   == {b \in store \ Ref : age[b] >= Grace}
         fixC   == cnt # Used
         deferDeliv == IF dexp THEN 1 ELSE 0
         deferScope == IF scope = "one" /\ wexp THEN 1 ELSE 0
         deferOther == Cardinality({v \in Vers : rst[v] = "pending" /\ v \notin store /\ ~vdue})
         unrec  == Cardinality({v \in Vers : rst[v] = "clean" /\ v \notin store}) + (IF "x1" \in store THEN 0 ELSE 1)
         n      == Cardinality(fixV) + Cardinality(fixO) + (IF fixL THEN 1 ELSE 0) + (IF fixW THEN 1 ELSE 0)
                   + (IF fixC THEN 1 ELSE 0)
         wr     == k = "apply"
         orphN  == Cardinality(fixO)
     IN /\ rst' = IF wr THEN [v \in Vers |-> IF v \in fixV THEN "scan_failed" ELSE rst[v]] ELSE rst
        /\ lst' = IF wr /\ fixL THEN "cleared" ELSE lst
        /\ wst' = IF wr /\ fixW THEN "cleared" ELSE wst
        /\ dst' = dst
        /\ store' = IF wr THEN store \ fixO ELSE store
        /\ cnt' = IF wr THEN Used ELSE cnt
        /\ settled' = (wr \/ settled)
        /\ lastRun' = <<k, n, settled, <<rst', lst', wst', dst', store', cnt'>> # <<rst, lst, wst, dst, store, cnt>>,
                        unrec, deferDeliv, orphN, deferScope, deferOther, fixO>>

RunGhost ==
  /\ expRun' = <<IF dexp THEN 1 ELSE 0, IF scope = "one" /\ wexp THEN 1 ELSE 0,
                 Cardinality({v \in Vers : rst[v] = "pending" /\ v \notin store /\ ~vdue})>>

Age ==
  /\ now < MaxNow
  /\ now' = now + 1
  /\ age' = [b \in Blobs |-> age[b] + 1]
  /\ lexp' \in {lexp, TRUE}
  /\ vdue' \in {vdue, TRUE}
  /\ settled' = FALSE
  /\ UNCHANGED <<rst, lst, dexp, dst, scope, wexp, wst, store, sinit, cnt, lastRun, expRun>>

ResAct ==
  \/ \E k \in RunKinds : Run(k) /\ RunGhost
  \/ Age

Request(m, t) ==
  /\ pend = NoT
  /\ UNCHANGED <<flyOn, sess>>
  /\ LET out == IF ~MacOk[t] THEN "reject"
                ELSE IF flyOn /\ Owner[t] \in Mach /\ Owner[t] # m THEN "replay"
                ELSE IF SessOf[t] \in sess[m] THEN "exec"
                ELSE "reject"
     IN /\ lastF' = <<m, t, out, IF out = "replay" THEN Owner[t] ELSE m, 0>>
        /\ pend' = IF out = "replay" THEN <<t, Owner[t]>> ELSE NoT

Inject(m, t) ==
  /\ pend = NoT /\ flyOn
  /\ UNCHANGED <<flyOn, sess, lastF>>
  /\ pend' = <<t, m>>

Arrive ==
  /\ pend # NoT
  /\ UNCHANGED <<flyOn, sess>>
  /\ LET t   == pend[1]
         m   == pend[2]
         out == IF MacOk[t] /\ SessOf[t] \in sess[m] THEN "exec" ELSE "reject"
     IN /\ lastF' = <<m, t, out, m, 1>>
        /\ pend' = NoT

FlyAct ==
  \/ \E m \in Mach, t \in Toks : (Request(m, t) \/ Inject(m, t)) /\ UNCHANGED qArr
  \/ Arrive /\ qArr' = pend

Event(e) ==
  CASE e = "readyOk"               -> lastRy' # NoT /\ lastRy'[1] = 200
    [] e = "readyDown"             -> lastRy' # NoT /\ lastRy'[1] = 503 /\ ~lastRy'[2] /\ ~lastRy'[3]
    [] e = "readyDraining"         -> lastRy' # NoT /\ lastRy'[1] = 503 /\ lastRy'[2] /\ lastRy'[3]
    [] e = "drainRefused"          -> lastAc' # NoT /\ ~lastAc'[1] /\ lastAc'[2]
    [] e = "drainedExit"           -> exited' /\ ~exited /\ sawIn /\ acc = done
    [] e = "drainDeadline"         -> exited' /\ ~exited /\ acc > done
    [] e = "aiOpened"              -> cb = "closed" /\ cb' = "open"
    [] e = "aiShortCircuit"        -> lastAi' # NoT /\ lastAi'[1] = "open" /\ ~lastAi'[3]
    [] e = "aiProbeBusy"           -> lastAi' # NoT /\ lastAi'[1] = "half_open" /\ ~lastAi'[3]
    [] e = "aiRecovered"           -> cb = "half_open" /\ cb' = "closed"
    [] e = "aiReopened"            -> cb = "half_open" /\ cb' = "open"
    [] e = "avRemoteClean"         -> lastSc' # NoT /\ lastSc'[3] = "clean" /\ lastSc'[4] = "clean"
    [] e = "avPrescreen"           -> lastSc' # NoT /\ lastSc'[2] /\ lastSc'[1] = "remote"
    [] e = "avRemoteInfected"      -> lastSc' # NoT /\ lastSc'[3] = "infected"
    [] e = "avRetried"             -> lastSc' # NoT /\ lastSc'[3] = "transient" /\ lastSc'[4] = "pending"
    [] e = "avRetryExhausted"      -> lastSc' # NoT /\ lastSc'[3] = "transient" /\ lastSc'[4] = "scan_failed"
    [] e = "avMalformed"           -> lastSc' # NoT /\ lastSc'[3] = "malformed"
    [] e = "avBootRefused"         -> boot' = "refused" /\ boot = "no" /\ prod /\ optIn
    [] e = "avLocalOptIn"          -> boot' = "local" /\ boot = "no"
    [] e = "limCrossMachine"       -> lastL' # NoT /\ lastL'[2] = "redis" /\ lastL'[3] = 429 /\ per[lastL'[1]] = 0
    [] e = "limFallback"           -> lastL' # NoT /\ lastL'[2] = "local" /\ lastL'[3] = 200 /\ lastL'[5] = "down"
    [] e = "limFallbackLimited"    -> lastL' # NoT /\ lastL'[2] = "local" /\ lastL'[3] = 429
    [] e = "limRecovered"          -> lastL' # NoT /\ lastL'[2] = "redis" /\ lastL'[3] = 200 /\ outW
    [] e = "limSlowFallback"       -> lastL' # NoT /\ lastL'[5] = "slow" /\ lastL'[3] = 200
    [] e = "dryPlanned"            -> lastRun' # NoT /\ lastRun'[1] = "dry" /\ lastRun'[2] > 0
    [] e = "applyFixed"            -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ lastRun'[2] > 0 /\ ~settled
    [] e = "applyRepeat"           -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ lastRun'[3] /\ lastRun'[2] = 0
    [] e = "youngKept"             -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ "o2" \in store' /\ age["o2"] < Grace
    [] e = "oldDeleted"            -> "o2" \in store /\ "o2" \notin store'
    [] e = "liveLeaseKept"         -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ ~lexp /\ lst' = "held"
    [] e = "unrecoverableReported" -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ lastRun'[5] = 2 /\ rst'["v2"] = "clean"
    [] e = "deferredKept"          -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ ~vdue /\ "v3" \notin store
                                        /\ rst'["v3"] = "pending" /\ lastRun'[9] > 0
    [] e = "boundaryDeleted"       -> "o1" \in store /\ "o1" \notin store' /\ age["o1"] = Grace
    [] e = "boundaryDryKept"       -> lastRun' # NoT /\ lastRun'[1] = "dry" /\ now' = now /\ "o1" \in store'
                                        /\ age["o1"] = Grace /\ lastRun'[7] = 1
    [] e = "deliveryDeferred"      -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ now' = now /\ lastRun'[3] /\ dexp
                                        /\ lastRun'[2] = 0 /\ lastRun'[6] > 0
    [] e = "scopeDeferred"         -> lastRun' # NoT /\ lastRun'[1] = "apply" /\ now' = now /\ scope = "one" /\ wexp
                                        /\ wst' = "held" /\ lastRun'[8] > 0
    [] e = "exportReclaimed"       -> scope = "all" /\ wst = "held" /\ wst' = "cleared"
    [] e = "flyLocal"              -> lastF' # NoT /\ lastF'[3] = "exec" /\ lastF'[5] = 0 /\ flyOn /\ lastF'[2] = "own"
    [] e = "flyReplayed"           -> lastF' # NoT /\ lastF'[3] = "exec" /\ lastF'[5] = 1 /\ lastF # NoT
                                        /\ lastF[3] = "replay"
    [] e = "flyTampered"           -> lastF' # NoT /\ lastF'[2] = "tampered" /\ lastF'[3] = "reject" /\ flyOn
    [] e = "flyLegacy"             -> lastF' # NoT /\ lastF'[2] = "legacy" /\ lastF'[3] = "exec" /\ flyOn
    [] e = "flyMissing"            -> lastF' # NoT /\ lastF'[3] = "reject" /\ MacOk[lastF'[2]] /\ ~flyOn
    [] OTHER                       -> lastF' # NoT /\ lastF'[5] = 1 /\ lastF'[3] = "reject" /\ MacOk[lastF'[2]]

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed # None /\ Event(armed) THEN hit \cup {armed} ELSE hit

Arm(w) ==
  /\ w \in {}
  /\ w \in ModeProbes[mode]
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, now, rdyVars, aiVars, avVars, limVars, resVars, flyVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ mode = "ready" /\ ((RdyAct /\ RdyGhost(FALSE)) \/ (Finish /\ RdyGhost(TRUE)))
     /\ UNCHANGED <<mode, now, aiVars, avVars, limVars, resVars, flyVars>> /\ Trace
  \/ mode = "ai" /\ AiAct /\ AiGhost
     /\ UNCHANGED <<mode, rdyVars, avVars, limVars, resVars, flyVars>> /\ Trace
  \/ mode = "av" /\ AvAct
     /\ UNCHANGED <<mode, now, rdyVars, aiVars, limVars, resVars, flyVars>> /\ Trace
  \/ mode = "limit" /\ LimAct
     /\ UNCHANGED <<mode, now, rdyVars, aiVars, avVars, resVars, flyVars>> /\ Trace
  \/ mode = "restore" /\ ResAct
     /\ UNCHANGED <<mode, rdyVars, aiVars, avVars, limVars, flyVars>> /\ Trace
  \/ mode = "fly" /\ FlyAct
     /\ UNCHANGED <<mode, now, rdyVars, aiVars, avVars, limVars, resVars>> /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

ReadyOnlyWhenUp       == lastRy # NoT /\ lastRy[1] = 200 => lastRy[2] /\ ~lastRy[3]
ReadyWhenUp           == lastRy # NoT /\ lastRy[2] /\ ~lastRy[3] => lastRy[1] = 200
DrainRefusesNew       == lastAc # NoT /\ lastAc[2] => ~lastAc[1]
AdmitBelowCap         == lastAc # NoT /\ ~lastAc[2] => lastAc[1]
FinishOne             == lastFin # NoT => lastFin[2] = IF lastFin[1] THEN 1 ELSE 0
ExitAfterDrain        == exited => drain /\ (acc = done \/ late)
HealthIgnoresChecks   == lastH # 0 => lastH = 200
NeverErrors           == lastAi # NoT => lastAi[4] # "error"
FallbackCoded         == lastAi # NoT /\ lastAi[4] = "fallback" => lastAi[5] = "provider_error"
SuccessUncoded        == lastAi # NoT /\ lastAi[4] = "ok" => lastAi[5] = "none" /\ lastAi[3]
OpenSkipsProvider     == lastAi # NoT /\ lastAi[1] # "closed" /\ ~lastAi[2] => ~lastAi[3]
SingleProbe           == Cardinality({c \in Callers : probe[c]}) <= 1
HalfOpenHasProbe      == (cb = "half_open") = (\E c \in Callers : probe[c])
OpensAtThreshold      == cb = "closed" => fails < Thr
OpenOnlyAtThreshold   == cb = "open" => fails = Thr
SuccessResets         == lastAi # NoT /\ lastAi[1] = "closed" /\ lastAi[4] = "ok" => fails = 0
CooldownKept          == lastHo # NoT => lastHo[1] = "half_open" /\ lastHo[2] >= Cool
ProdNeedsScanner      == boot = "local" => ~prod
NoSilentLocal         == boot = "local" => optIn
PrescreenNoEgress     == kind = "eicar" => ~egress
PrescreenQuarantines  == kind = "eicar" /\ vst # "pending" => vst = "quarantined"
RemoteFailClosed      == boot = "remote" /\ vst = "clean" => kind = "clean"
InfectedQuarantined   == lastSc # NoT /\ lastSc[3] = "infected" => lastSc[4] = "quarantined"
TransientRetries      == lastSc # NoT /\ lastSc[3] = "transient" /\ att < MaxAtt => lastSc[4] = "pending"
TransientCounted      == lastSc # NoT /\ lastSc[3] = "transient" => att >= 1
MalformedFails        == lastSc # NoT /\ lastSc[3] = "malformed" => lastSc[4] = "scan_failed"
RetryBounded          == vst = "pending" => att < MaxAtt
ServeOnlyClean        == lastDl # NoT /\ lastDl[2] => lastDl[1] = "clean"
NeverUnavailable      == lastL # NoT => lastL[3] # 503
RetryAfterSet         == lastL # NoT /\ lastL[3] = 429 => lastL[4]
PathMatchesRedis      == lastL # NoT => ((lastL[2] = "redis") = (lastL[5] = "up"))
SharedBound           == ~outW => allowW <= Lim
LocalBound            == \A m \in Mach : local[m] <= LocLim
OutageBound           == allowW <= Lim + LocLim * Cardinality(Mach)
DryRunNoWrites        == lastRun # NoT /\ lastRun[1] = "dry" => ~lastRun[4]
ApplyIdempotent       == lastRun # NoT /\ lastRun[1] = "apply" /\ lastRun[3] => lastRun[2] = 0 /\ ~lastRun[4]
TerminalFrozen        == \A v \in Vers : RInit[v] = "clean" => rst[v] = "clean"
FailOnlyMissing       == \A v \in Vers : RInit[v] = "pending" /\ rst[v] = "scan_failed" => v \notin sinit
RefKept               == \A b \in sinit \cap Ref : b \in store
PendingResolved       == settled => \A v \in Vers : rst[v] = "pending" /\ v \notin store => ~vdue
CounterMatches        == settled => cnt = Used
OrphanGrace           == \A b \in sinit \ Ref : b \notin store => age[b] >= Grace
OrphanSwept           == settled => \A b \in store \ Ref : age[b] < Grace
LiveLeaseKept         == (lst = "cleared" => lexp) /\ (wst = "cleared" => wexp)
ExpiredLeaseCleared   == settled /\ lexp => lst = "cleared"
DeliveryLeaseDeferred == dst = "held"
ScopedExportKept      == scope = "one" => wst = "held"
ExportLeaseCleared    == settled /\ scope = "all" /\ wexp => wst = "cleared"
ReportMatchesWrites   == lastRun # NoT /\ lastRun[1] = "apply" => ((lastRun[2] > 0) = lastRun[4])
ReportMatchesPlan     == lastRun # NoT => lastRun[7] = Cardinality(lastRun[10])
DeferDeliveryReported == lastRun # NoT => lastRun[6] = expRun[1]
DeferScopeReported    == lastRun # NoT => lastRun[8] = expRun[2]
DeferOtherReported    == lastRun # NoT => lastRun[9] = expRun[3]
ForgedRejected        == lastF # NoT /\ ~MacOk[lastF[2]] => lastF[3] = "reject"
ReplayNeedsFly        == lastF # NoT /\ lastF[3] = "replay" => flyOn
ReplayToOwner         == lastF # NoT /\ lastF[3] = "replay" => lastF[4] = Owner[lastF[2]] /\ lastF[4] # lastF[1]
KnownSessionRouted    == lastF # NoT /\ lastF[5] = 0 /\ flyOn /\ MacOk[lastF[2]] /\ Owner[lastF[2]] \in Mach
                           /\ SessOf[lastF[2]] \in sess[Owner[lastF[2]]] => lastF[3] # "reject"
ExecHasSession        == lastF # NoT /\ lastF[3] = "exec" => SessOf[lastF[2]] \in sess[lastF[1]]
ReplayQueueTargetMatchesOwner == pend # NoT /\ lastF # NoT /\ lastF[3] = "replay" => pend = <<lastF[2], lastF[4]>>
ArrivalAtOwnerExecutesValid   == lastF # NoT /\ lastF[5] = 1 /\ MacOk[lastF[2]] /\ SessOf[lastF[2]] \in sess[lastF[1]]
                                   => lastF[3] = "exec"
ReplayDeliveredToQueuedTarget == lastF # NoT /\ lastF[5] = 1
                                   => /\ qArr # NoT /\ lastF[1] = qArr[2] /\ lastF[4] = qArr[2] /\ lastF[2] = qArr[1]
                                      /\ lastF[3] = IF MacOk[qArr[1]] /\ SessOf[qArr[1]] \in sess[qArr[2]]
                                                    THEN "exec" ELSE "reject"

Witness(w)                   == armed # w \/ w \notin hit
WitnessReadyOk               == Witness("readyOk")
WitnessReadyDown             == Witness("readyDown")
WitnessReadyDraining         == Witness("readyDraining")
WitnessDrainRefused          == Witness("drainRefused")
WitnessDrainedExit           == Witness("drainedExit")
WitnessDrainDeadline         == Witness("drainDeadline")
WitnessAiOpened              == Witness("aiOpened")
WitnessAiShortCircuit        == Witness("aiShortCircuit")
WitnessAiProbeBusy           == Witness("aiProbeBusy")
WitnessAiRecovered           == Witness("aiRecovered")
WitnessAiReopened            == Witness("aiReopened")
WitnessAvRemoteClean         == Witness("avRemoteClean")
WitnessAvPrescreen           == Witness("avPrescreen")
WitnessAvRemoteInfected      == Witness("avRemoteInfected")
WitnessAvRetried             == Witness("avRetried")
WitnessAvRetryExhausted      == Witness("avRetryExhausted")
WitnessAvMalformed           == Witness("avMalformed")
WitnessAvBootRefused         == Witness("avBootRefused")
WitnessAvLocalOptIn          == Witness("avLocalOptIn")
WitnessLimCrossMachine       == Witness("limCrossMachine")
WitnessLimFallback           == Witness("limFallback")
WitnessLimFallbackLimited    == Witness("limFallbackLimited")
WitnessLimRecovered          == Witness("limRecovered")
WitnessLimSlowFallback       == Witness("limSlowFallback")
WitnessDryPlanned            == Witness("dryPlanned")
WitnessApplyFixed            == Witness("applyFixed")
WitnessApplyRepeat           == Witness("applyRepeat")
WitnessYoungKept             == Witness("youngKept")
WitnessOldDeleted            == Witness("oldDeleted")
WitnessLiveLeaseKept         == Witness("liveLeaseKept")
WitnessUnrecoverableReported == Witness("unrecoverableReported")
WitnessDeferredKept          == Witness("deferredKept")
WitnessBoundaryDeleted       == Witness("boundaryDeleted")
WitnessBoundaryDryKept       == Witness("boundaryDryKept")
WitnessDeliveryDeferred      == Witness("deliveryDeferred")
WitnessScopeDeferred         == Witness("scopeDeferred")
WitnessExportReclaimed       == Witness("exportReclaimed")
WitnessFlyLocal              == Witness("flyLocal")
WitnessFlyReplayed           == Witness("flyReplayed")
WitnessFlyTampered           == Witness("flyTampered")
WitnessFlyLegacy             == Witness("flyLegacy")
WitnessFlyMissing            == Witness("flyMissing")
WitnessFlyLoopRefused        == Witness("flyLoopRefused")
=============================================================================
