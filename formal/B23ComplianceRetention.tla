---------------------------- MODULE B23ComplianceRetention ----------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS MaxNow

None      == "none"
NoT       == <<>>
Never     == MaxNow + 1
Modes     == {"redact", "audit", "settings", "blob", "trim", "export", "delete"}

Actors    == {"admin", "member", "adapter"}
Msgs      == {"m1", "m2", "m3"}
Kind      == [m \in Msgs |-> CASE m = "m1" -> "ordinary" [] m = "m2" -> "request" [] OTHER -> "approval_request"]
CMsgs     == {m \in Msgs : Kind[m] # "ordinary"}
Blks      == {"live", "deleted", "redacted"}
ROuts     == {"redacted", "already", "forbidden", "not_correlated"}

AEv       == {"e1", "e2", "e3", "f1"}
Own       == {"e1", "e2", "e3"}
Start     == {"e1", "e2"}
Ord       == [e \in AEv |-> CASE e = "e1" -> 1 [] e = "e2" -> 2 [] e = "e3" -> 3 [] OTHER -> 2]
Chan      == [e \in AEv |-> IF e = "e2" THEN "c2" ELSE "c1"]
Filters   == {"all", "c1"}
Top       == 4

Plans     == {"beta", "team"}
Classes   == {"blob", "msg", "ai", "audit"}
Lo(p, c)  == CASE c = "blob" -> (IF p = "beta" THEN 2 ELSE 1)
               [] c = "msg"  -> (IF p = "beta" THEN 2 ELSE 1)
               [] c = "ai"   -> 2
               [] OTHER      -> 1
Hi(p, c)  == CASE c = "blob" -> (IF p = "beta" THEN 3 ELSE 4)
               [] c = "msg"  -> (IF p = "beta" THEN 3 ELSE 4)
               [] c = "ai"   -> (IF p = "beta" THEN 3 ELSE 4)
               [] OTHER      -> (IF p = "beta" THEN 1 ELSE 2)
Days      == 1..4
BAge(t, n) == IF t = Never THEN MaxNow ELSE n - t
Other(p)  == IF p = "beta" THEN "team" ELSE "beta"
Base      == [c \in Classes |-> CASE c = "ai" -> 3 [] c = "audit" -> 1 [] OTHER -> 2]
WinInit(m, p) ==
  CASE m = "settings" -> {w \in [Classes -> Days] : \A c \in Classes : Lo(p, c) <= w[c] /\ w[c] <= Hi(p, c)}
    [] m = "trim"     -> {[c \in Classes |-> CASE c = "msg" -> v [] c = "ai" -> u [] OTHER -> Base[c]] : v \in 1..4, u \in 2..4}
    [] OTHER          -> {Base}

Blobs     == {"b1", "b2", "b3"}
Scan      == [b \in Blobs |-> IF b = "b3" THEN "quarantined" ELSE "clean"]
Stamp     == 0..Never
RdOuts    == {"ok", "revoked", "purged", "quarantined"}
DMsgs     == {"d1", "d2"}
Metas     == {"live", "tomb", "purged", "gone"}
AiRows    == {"a1", "a2"}

Workers   == {"w1", "w2"}
Req       == {"channels", "dms", "messages", "revisions", "memories", "audit", "artefacts"}
Banned    == {"private", "secrets", "othersPersonal"}
Bins      == {"k1", "k2"}
Rank      == [k \in Bins |-> IF k = "k1" THEN 1 ELSE 2]
Size(S)   == (IF "k1" \in S THEN 1 ELSE 0) + (IF "k2" \in S THEN 2 ELSE 0)
Caps      == {2, 3, 4}
Toks      == 1..2
XStates   == {"none", "pending", "exporting", "ready", "failed", "expired"}
XOuts     == {"ready", "failed", "already_published", "stale"}
XCalls    == {"finish", "fail"}

Roles     == {"owner", "admin"}
DStates   == {"active", "scheduled", "deleted"}
Objs      == {"o1", "o2"}
Callers   == {"postgres", "runtime", "reader"}

Probes    == {"redacted", "redactLocked", "redactRepeat", "memberRefused", "adapterRefused", "ordinaryRefused",
              "deleteLocked", "redactClosed",
              "pageAll", "filtered", "foreignHidden", "readerRefused", "newerSkipped",
              "downgradeClamped", "outOfBounds", "memberUpdate", "teamWider",
              "blobPurged", "parentPurged", "quarantineNamed", "youngKept", "purgedRevoked", "extendAfterClaim",
              "msgPurged", "aiPurged", "currentKept",
              "exportReady", "staleRefused", "leaseReclaimed", "truncated", "expiredRefused", "exportLocked",
              "exportExactCap", "lapsedRefused", "lateUpload", "finishReplayKept", "failReplayKept",
              "requested", "canceled", "finalized", "adminRefused", "lateCancel", "scheduledLocked",
              "cancelStaysLocked", "tamperRefused", "cancelKeepsObjects", "requestLocked"}

ModeProbes == [m \in Modes |->
  CASE m = "redact"   -> {"redacted", "redactLocked", "redactRepeat", "memberRefused", "adapterRefused",
                          "ordinaryRefused", "deleteLocked", "redactClosed"}
    [] m = "audit"    -> {"pageAll", "filtered", "foreignHidden", "readerRefused", "newerSkipped"}
    [] m = "settings" -> {"downgradeClamped", "outOfBounds", "memberUpdate", "teamWider"}
    [] m = "blob"     -> {"blobPurged", "parentPurged", "quarantineNamed", "youngKept", "purgedRevoked",
                          "extendAfterClaim"}
    [] m = "trim"     -> {"msgPurged", "aiPurged", "currentKept"}
    [] m = "export"   -> {"exportReady", "staleRefused", "leaseReclaimed", "truncated", "expiredRefused",
                          "exportLocked", "exportExactCap", "lapsedRefused", "lateUpload", "finishReplayKept",
                          "failReplayKept"}
    [] OTHER          -> {"requested", "canceled", "finalized", "adminRefused", "lateCancel", "scheduledLocked",
                          "cancelStaysLocked", "tamperRefused", "cancelKeepsObjects", "requestLocked"}]

VARIABLES mode, rlock,
          blk, ent, srch, est, rAud, lastR, lastD,
          evs, filt, cur, pSeen, pk, lastA,
          plan, win, lastU, lastP,
          now, revAt, sdel, claim, sobj, scnt, lastRd, lastMk, lastPg,
          delAt, meta, revs, aiRows, aiAt, curM, tcnt,
          xs, tok, wtok, upd, lease, ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl,
          ds, due, bw, objs, oinit, arows, dAud, rows, lastDel, lastW, lastT,
          armed, hit

redVars == <<blk, ent, srch, est, rAud, lastR, lastD>>
audVars == <<evs, filt, cur, pSeen, pk, lastA>>
setVars == <<plan, win, lastU, lastP>>
bloVars == <<revAt, sdel, claim, sobj, scnt, lastRd, lastMk>>
trmVars == <<delAt, meta, revs, aiRows, aiAt, curM, tcnt>>
expVars == <<xs, tok, wtok, upd, lease, ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>
delVars == <<ds, due, bw, objs, oinit, arows, dAud, rows, lastDel, lastW, lastT>>
vars    == <<mode, rlock, redVars, audVars, setVars, now, lastPg, bloVars, trmVars, expVars, delVars, armed, hit>>

TypeOK ==
  /\ mode \in Modes /\ rlock \in BOOLEAN
  /\ blk \in [Msgs -> Blks] /\ ent \in [Msgs -> {"none", "text", "scrubbed"}] /\ srch \in [Msgs -> BOOLEAN]
  /\ est \in [Msgs -> {"none", "open", "closed"}] /\ rAud \in [Msgs -> 0..2]
  /\ lastR \in {NoT} \cup (Actors \X Msgs \X ROuts \X {"none", "open", "closed"} \X {"none", "open", "closed"} \X BOOLEAN)
  /\ lastD \in {NoT} \cup (BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ evs \subseteq AEv /\ filt \in Filters /\ cur \in 0..Top /\ pSeen \in [AEv -> 0..2]
  /\ pk \in {"human", "audit-reader"}
  /\ lastA \in {NoT} \cup (Actors \X BOOLEAN \X (SUBSET AEv) \X {"human", "audit-reader"} \X {"list", "get"})
  /\ plan \in Plans /\ win \in [Classes -> Days]
  /\ lastU \in {NoT} \cup (Actors \X BOOLEAN \X Days \X BOOLEAN)
  /\ lastP \in {NoT} \cup ([Classes -> Days] \X [Classes -> Days] \X Plans)
  /\ now \in 0..MaxNow
  /\ revAt \in [Blobs -> Stamp] /\ sdel \in [Blobs -> BOOLEAN] /\ scnt \in 0..3
  /\ claim \in [Blobs -> BOOLEAN] /\ sobj \in [Blobs -> BOOLEAN]
  /\ lastRd \in {NoT} \cup (Blobs \X RdOuts \X RdOuts \X BOOLEAN)
  /\ lastMk \in {NoT} \cup (Blobs \X BOOLEAN)
  /\ lastPg \in {NoT} \cup ({"blob", "msg", "ai"} \X (0..MaxNow) \X Days)
  /\ delAt \in [DMsgs -> Stamp] /\ meta \in [DMsgs -> Metas] /\ revs \in [DMsgs -> {"text", "scrubbed"}]
  /\ aiRows \subseteq AiRows /\ aiAt \in [AiRows -> 0..MaxNow] /\ curM \in [AiRows -> BOOLEAN] /\ tcnt \in 0..2
  /\ xs \in XStates /\ tok \in 0..2 /\ wtok \in [Workers -> 0..2] /\ upd \in [Workers -> BOOLEAN]
  /\ lease \in BOOLEAN /\ ttl \in BOOLEAN
  /\ content \subseteq (Req \cup Banned) /\ bins \subseteq Bins /\ trunc \subseteq Bins
  /\ obj \in [Toks -> 0..2] /\ pubk \in 0..2 /\ xsha \in 0..2 /\ xcap \in Caps /\ xscnt \in 0..3
  /\ lastX \in {NoT} \cup (Workers \X Toks \X Toks \X XOuts \X BOOLEAN \X XCalls)
  /\ lastCr \in {NoT} \cup (Actors \X BOOLEAN \X BOOLEAN)
  /\ lastDl \in {NoT} \cup (Actors \X BOOLEAN \X XStates \X BOOLEAN)
  /\ ds \in DStates /\ due \in BOOLEAN /\ bw \in BOOLEAN /\ objs \subseteq Objs /\ oinit \subseteq Objs
  /\ arows \in 0..4
  /\ dAud \in 0..3 /\ rows \in BOOLEAN
  /\ lastDel \in {NoT} \cup (Roles \X {"request", "cancel"} \X BOOLEAN \X BOOLEAN \X DStates \X BOOLEAN)
  /\ lastW \in {NoT} \cup (BOOLEAN \X DStates \X BOOLEAN)
  /\ lastT \in {NoT} \cup (Callers \X BOOLEAN)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes /\ rlock = FALSE
  /\ blk = [m \in Msgs |-> "live"] /\ ent = [m \in Msgs |-> IF m \in CMsgs THEN "text" ELSE "none"]
  /\ srch = [m \in Msgs |-> TRUE] /\ est = [m \in Msgs |-> IF m \in CMsgs THEN "open" ELSE "none"]
  /\ rAud = [m \in Msgs |-> 0] /\ lastR = NoT /\ lastD = NoT
  /\ evs = {"e1", "e2", "f1"} /\ filt \in (IF mode = "audit" THEN Filters ELSE {"all"}) /\ cur = Top /\ pSeen = [e \in AEv |-> 0] /\ pk = "human"
  /\ lastA = NoT
  /\ plan \in (IF mode = "settings" THEN Plans ELSE {"team"})
  /\ win \in WinInit(mode, plan)
  /\ lastU = NoT /\ lastP = NoT
  /\ now = 0 /\ lastPg = NoT
  /\ revAt = [b \in Blobs |-> IF b = "b2" THEN Never ELSE 0]
  /\ sdel = [b \in Blobs |-> b = "b3"] /\ scnt = 2 /\ lastRd = NoT
  /\ claim = [b \in Blobs |-> FALSE] /\ sobj = [b \in Blobs |-> b # "b3"] /\ lastMk = NoT
  /\ delAt = [d \in DMsgs |-> IF d = "d1" THEN 0 ELSE Never]
  /\ meta = [d \in DMsgs |-> IF d = "d1" THEN "tomb" ELSE "live"] /\ revs = [d \in DMsgs |-> "text"]
  /\ aiRows = AiRows /\ aiAt = [a \in AiRows |-> 0] /\ curM = [a \in AiRows |-> a = "a2"] /\ tcnt = 1
  /\ xs = "none" /\ tok = 0 /\ wtok = [w \in Workers |-> 0] /\ upd = [w \in Workers |-> FALSE]
  /\ lease = FALSE /\ ttl = FALSE /\ content = {} /\ bins = {} /\ trunc = {}
  /\ obj = [k \in Toks |-> 0] /\ pubk = 0 /\ xsha = 0 /\ xscnt = 0
  /\ xcap \in (IF mode = "export" THEN Caps ELSE {2})
  /\ lastX = NoT /\ lastCr = NoT /\ lastDl = NoT
  /\ ds = "active" /\ due = FALSE
  /\ bw \in (IF mode = "delete" THEN BOOLEAN ELSE {TRUE})
  /\ objs \in (IF mode = "delete" THEN {Objs, {}} ELSE {Objs}) /\ oinit = objs
  /\ arows = 1 /\ dAud = 0 /\ rows = TRUE
  /\ lastDel = NoT /\ lastW = NoT /\ lastT = NoT
  /\ armed = None /\ hit = {}

Flip ==
  /\ rlock' = ~rlock
  /\ UNCHANGED <<redVars, audVars, setVars, now, lastPg, bloVars, trmVars, expVars, delVars>>

Redact(a, m) ==
  /\ UNCHANGED <<est, lastD, rlock>>
  /\ LET out == IF a # "admin" THEN "forbidden"
                ELSE IF Kind[m] = "ordinary" THEN "not_correlated"
                ELSE IF blk[m] = "redacted" THEN "already"
                ELSE "redacted"
     IN /\ blk' = IF out = "redacted" THEN [blk EXCEPT ![m] = "redacted"] ELSE blk
        /\ ent' = IF out = "redacted" THEN [ent EXCEPT ![m] = "scrubbed"] ELSE ent
        /\ srch' = IF out = "redacted" THEN [srch EXCEPT ![m] = FALSE] ELSE srch
        /\ rAud' = IF out = "redacted" THEN [rAud EXCEPT ![m] = @ + 1] ELSE rAud
        /\ lastR' = <<a, m, out, est[m], est'[m], rlock>>

DeleteMsg(m) ==
  /\ Kind[m] = "ordinary"
  /\ LET ok == blk[m] = "live"
     IN /\ blk' = IF ok THEN [blk EXCEPT ![m] = "deleted"] ELSE blk
        /\ srch' = IF ok THEN [srch EXCEPT ![m] = FALSE] ELSE srch
        /\ lastD' = <<blk[m] = "live", ok, rlock>>
  /\ UNCHANGED <<ent, est, rAud, lastR, rlock>>

Close(m) ==
  /\ m \in CMsgs /\ est[m] = "open"
  /\ est' = [est EXCEPT ![m] = "closed"]
  /\ UNCHANGED <<blk, ent, srch, rAud, lastR, lastD, rlock>>

RedAct ==
  \/ \E a \in Actors, m \in Msgs : Redact(a, m)
  \/ \E m \in Msgs : DeleteMsg(m)
  \/ \E m \in Msgs : Close(m)
  \/ Flip /\ UNCHANGED redVars

AppendAudit ==
  /\ "e3" \notin evs
  /\ evs' = evs \cup {"e3"}
  /\ UNCHANGED <<filt, cur, pSeen, pk, lastA>>

Page(a) ==
  /\ LET ok   == a = "admin"
         cand == {e \in evs \cap Own : Ord[e] < cur /\ (filt = "all" \/ Chan[e] = filt)}
         pick == IF ok /\ cand # {} THEN {CHOOSE e \in cand : \A x \in cand : Ord[x] <= Ord[e]} ELSE {}
         dur  == IF ok THEN "audit-reader" ELSE "human"
     IN /\ cur' = IF pick = {} THEN cur ELSE Ord[CHOOSE e \in pick : TRUE]
        /\ pSeen' = [e \in AEv |-> IF e \in pick THEN pSeen[e] + 1 ELSE pSeen[e]]
        /\ pk' = "human"
        /\ lastA' = <<a, ok, pick, dur, "list">>
  /\ UNCHANGED <<evs, filt>>

GetAudit(a, e) ==
  /\ LET ok  == a = "admin"
         res == IF ok /\ e \in evs \cap Own THEN {e} ELSE {}
         dur == IF ok THEN "audit-reader" ELSE "human"
     IN /\ pk' = "human"
        /\ lastA' = <<a, ok, res, dur, "get">>
  /\ UNCHANGED <<evs, filt, cur, pSeen>>

AudAct ==
  \/ AppendAudit
  \/ \E a \in Actors : Page(a)
  \/ \E a \in Actors, e \in AEv : GetAudit(a, e)

Update(a, c, v) ==
  /\ LET inb == Lo(plan, c) <= v /\ v <= Hi(plan, c)
         ok  == a = "admin" /\ inb
     IN /\ win' = IF ok THEN [win EXCEPT ![c] = v] ELSE win
        /\ lastU' = <<a, ok, v, Lo(plan, c) <= v /\ v <= Hi(plan, c)>>
  /\ UNCHANGED <<plan, lastP>>

ChangePlan ==
  /\ plan' = Other(plan)
  /\ win' = [c \in Classes |-> IF win[c] < Lo(Other(plan), c) THEN Lo(Other(plan), c)
                               ELSE IF win[c] > Hi(Other(plan), c) THEN Hi(Other(plan), c)
                               ELSE win[c]]
  /\ lastP' = <<win, win', Other(plan)>>
  /\ UNCHANGED <<lastU>>

SetAct ==
  \/ \E a \in Actors, c \in Classes, v \in Days : Update(a, c, v)
  \/ ChangePlan

Tick ==
  /\ now < MaxNow
  /\ now' = now + 1
  /\ UNCHANGED <<lastPg>>

RevokeParent ==
  /\ revAt["b2"] = Never
  /\ revAt' = [revAt EXCEPT !["b2"] = now]
  /\ UNCHANGED <<sdel, claim, sobj, scnt, lastRd, lastMk, lastPg, now, win>>

SetBlobWindow(v) ==
  /\ win' = [win EXCEPT !["blob"] = v]
  /\ UNCHANGED <<bloVars, lastPg, now>>

ClaimBlob(b) ==
  /\ ~claim[b] /\ ~sdel[b] /\ Scan[b] = "clean" /\ revAt[b] # Never
  /\ BAge(revAt[b], now) >= win["blob"]
  /\ claim' = [claim EXCEPT ![b] = TRUE]
  /\ lastPg' = <<"blob", BAge(revAt[b], now), win["blob"]>>
  /\ UNCHANGED <<revAt, sdel, sobj, scnt, lastRd, lastMk, now, win>>

DeleteBlob(b) ==
  /\ sobj[b] /\ claim[b]
  /\ sobj' = [sobj EXCEPT ![b] = FALSE]
  /\ UNCHANGED <<revAt, sdel, claim, scnt, lastRd, lastMk, lastPg, now, win>>

MarkBlob(b) ==
  /\ ~sdel[b] /\ Scan[b] = "clean" /\ ~sobj[b]
  /\ LET ok == claim[b]
     IN /\ sdel' = IF ok THEN [sdel EXCEPT ![b] = TRUE] ELSE sdel
        /\ scnt' = IF ok THEN scnt - 1 ELSE scnt
        /\ lastMk' = <<b, ok>>
  /\ UNCHANGED <<revAt, claim, sobj, lastRd, lastPg, now, win>>

ReadBlob(b) ==
  /\ LET res == IF Scan[b] = "quarantined" THEN "quarantined"
                ELSE IF sdel[b] THEN "purged"
                ELSE IF revAt[b] # Never THEN "revoked"
                ELSE "ok"
         pub == IF res = "purged" THEN "revoked" ELSE res
     IN lastRd' = <<b, res, pub, sdel[b]>>
  /\ UNCHANGED <<revAt, sdel, claim, sobj, scnt, lastMk, lastPg, now, win>>

BloAct ==
  \/ Tick /\ UNCHANGED <<bloVars, win>>
  \/ RevokeParent
  \/ \E v \in Lo(plan, "blob")..Hi(plan, "blob") : SetBlobWindow(v)
  \/ \E b \in Blobs : ClaimBlob(b)
  \/ \E b \in Blobs : DeleteBlob(b)
  \/ \E b \in Blobs : MarkBlob(b)
  \/ \E b \in Blobs : ReadBlob(b)

SoftDelete ==
  /\ meta["d2"] = "live"
  /\ meta' = [meta EXCEPT !["d2"] = "tomb"]
  /\ delAt' = [delAt EXCEPT !["d2"] = now]
  /\ UNCHANGED <<revs, aiRows, aiAt, curM, tcnt, lastPg, now>>

PurgeMsg(d) ==
  /\ meta[d] = "tomb" /\ delAt[d] # Never
  /\ BAge(delAt[d], now) >= win["msg"]
  /\ meta' = [meta EXCEPT ![d] = "purged"]
  /\ revs' = [revs EXCEPT ![d] = "scrubbed"]
  /\ lastPg' = <<"msg", BAge(delAt[d], now), win["msg"]>>
  /\ UNCHANGED <<delAt, aiRows, aiAt, curM, tcnt, now>>

PurgeAi(r) ==
  /\ r \in aiRows /\ ~curM[r]
  /\ now - aiAt[r] > win["ai"]
  /\ aiRows' = aiRows \ {r}
  /\ lastPg' = <<"ai", now - aiAt[r], win["ai"]>>
  /\ UNCHANGED <<delAt, meta, revs, aiAt, curM, tcnt, now>>

MonthRoll ==
  /\ curM["a2"]
  /\ curM' = [r \in AiRows |-> FALSE]
  /\ tcnt' = 0
  /\ UNCHANGED <<delAt, meta, revs, aiRows, aiAt, lastPg, now>>

TrmAct ==
  \/ Tick /\ UNCHANGED trmVars
  \/ SoftDelete
  \/ \E d \in DMsgs : PurgeMsg(d)
  \/ \E r \in AiRows : PurgeAi(r)
  \/ MonthRoll

CreateExport(a) ==
  /\ xs = "none"
  /\ LET ok == a = "admin"
     IN /\ xs' = IF ok THEN "pending" ELSE xs
        /\ lastCr' = <<a, ok, rlock>>
  /\ UNCHANGED <<tok, wtok, upd, lease, ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastDl>>

Claim(w) ==
  /\ \/ xs = "pending"
     \/ xs = "exporting" /\ ~lease
  /\ tok < 2
  /\ xs' = "exporting"
  /\ tok' = tok + 1
  /\ wtok' = [wtok EXCEPT ![w] = tok + 1]
  /\ upd' = [upd EXCEPT ![w] = FALSE]
  /\ lease' = TRUE
  /\ UNCHANGED <<ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>

Lapse ==
  /\ xs = "exporting" /\ lease
  /\ lease' = FALSE
  /\ UNCHANGED <<xs, tok, wtok, upd, ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>

Upload(w) ==
  /\ wtok[w] # 0 /\ ~upd[w] /\ xs \in {"exporting", "ready"}
  /\ obj' = [obj EXCEPT ![wtok[w]] = wtok[w]]
  /\ upd' = [upd EXCEPT ![w] = TRUE]
  /\ UNCHANGED <<xs, tok, wtok, lease, ttl, content, bins, trunc, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>

Finish(w) ==
  /\ wtok[w] # 0 /\ upd[w]
  /\ LET ok   == xs = "exporting" /\ wtok[w] = tok /\ lease
         pub  == xs = "ready" /\ wtok[w] = pubk
         pick == IF Size(Bins) <= xcap THEN Bins
                 ELSE IF Size({"k1"}) <= xcap THEN {"k1"}
                 ELSE {}
     IN /\ xs' = IF ok THEN "ready" ELSE xs
        /\ content' = IF ok THEN Req ELSE content
        /\ bins' = IF ok THEN pick ELSE bins
        /\ trunc' = IF ok THEN Bins \ pick ELSE trunc
        /\ pubk' = IF ok THEN wtok[w] ELSE pubk
        /\ xsha' = IF ok THEN wtok[w] ELSE xsha
        /\ obj' = IF ok \/ pub THEN obj ELSE [obj EXCEPT ![wtok[w]] = 0]
        /\ lastX' = <<w, wtok[w], tok, IF ok THEN "ready" ELSE IF pub THEN "already_published" ELSE "stale", lease,
                       "finish">>
        /\ \/ ok /\ UNCHANGED <<wtok, upd>>
           \/ wtok' = [wtok EXCEPT ![w] = 0] /\ upd' = [upd EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<tok, lease, ttl, xcap, xscnt, lastCr, lastDl>>

FailExport(w) ==
  /\ wtok[w] # 0
  /\ LET pub == xs = "ready" /\ wtok[w] = pubk
     IN /\ pub \/ (xs = "exporting" /\ wtok[w] = tok /\ lease)
        /\ xs' = IF pub THEN xs ELSE "failed"
        /\ obj' = IF pub THEN obj ELSE [obj EXCEPT ![wtok[w]] = 0]
        /\ lastX' = <<w, wtok[w], tok, IF pub THEN "already_published" ELSE "failed", lease, "fail">>
  /\ wtok' = [wtok EXCEPT ![w] = 0]
  /\ upd' = [upd EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<tok, lease, ttl, content, bins, trunc, pubk, xsha, xcap, xscnt, lastCr, lastDl>>

TtlTick ==
  /\ xs = "ready" /\ ~ttl
  /\ ttl' = TRUE
  /\ UNCHANGED <<xs, tok, wtok, upd, lease, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>

ExpireExport ==
  /\ xs = "ready" /\ ttl
  /\ xs' = "expired"
  /\ obj' = [k \in Toks |-> 0]
  /\ UNCHANGED <<tok, wtok, upd, lease, ttl, content, bins, trunc, pubk, xsha, xcap, xscnt, lastX, lastCr, lastDl>>

Download(a) ==
  /\ LET ok == a = "admin" /\ xs = "ready" /\ ~ttl
     IN lastDl' = <<a, ok, xs, ttl>>
  /\ UNCHANGED <<xs, tok, wtok, upd, lease, ttl, content, bins, trunc, obj, pubk, xsha, xcap, xscnt, lastX, lastCr>>

ExpAct ==
  \/ \E a \in Actors : CreateExport(a) /\ UNCHANGED rlock
  \/ \E w \in Workers : Claim(w) /\ UNCHANGED rlock
  \/ Lapse /\ UNCHANGED rlock
  \/ \E w \in Workers : Upload(w) /\ UNCHANGED rlock
  \/ \E w \in Workers : Finish(w) /\ UNCHANGED rlock
  \/ \E w \in Workers : FailExport(w) /\ UNCHANGED rlock
  \/ TtlTick /\ UNCHANGED rlock
  \/ ExpireExport /\ UNCHANGED rlock
  \/ \E a \in Actors : Download(a) /\ UNCHANGED rlock
  \/ Flip /\ UNCHANGED expVars

RequestDeletion(r) ==
  /\ LET ok == r = "owner" /\ ds = "active"
     IN /\ ds' = IF ok THEN "scheduled" ELSE ds
        /\ due' = IF ok THEN FALSE ELSE due
        /\ arows' = IF ok THEN arows + 1 ELSE arows
        /\ dAud' = IF ok THEN dAud + 1 ELSE dAud
        /\ lastDel' = <<r, "request", ok, due, ds, bw>>
  /\ dAud < 3
  /\ UNCHANGED <<bw, objs, oinit, rows, lastW, lastT>>

CancelDeletion(r) ==
  /\ LET ok == r = "owner" /\ ds = "scheduled" /\ ~due
     IN /\ ds' = IF ok THEN "active" ELSE ds
        /\ arows' = IF ok THEN arows + 1 ELSE arows
        /\ dAud' = IF ok THEN dAud + 1 ELSE dAud
        /\ lastDel' = <<r, "cancel", ok, due, ds, bw>>
  /\ dAud < 3
  /\ UNCHANGED <<due, bw, objs, oinit, rows, lastW, lastT>>

Elapse ==
  /\ ds = "scheduled" /\ ~due
  /\ due' = TRUE
  /\ UNCHANGED <<ds, bw, objs, oinit, arows, dAud, rows, lastDel, lastW, lastT>>

PurgeObject(o) ==
  /\ ds = "scheduled" /\ due
  /\ objs' = objs \ {o}
  /\ UNCHANGED <<ds, due, bw, oinit, arows, dAud, rows, lastDel, lastW, lastT>>

Finalize ==
  /\ ds = "scheduled" /\ due /\ objs = {}
  /\ ds' = "deleted"
  /\ rows' = FALSE
  /\ arows' = 0
  /\ UNCHANGED <<due, bw, objs, oinit, dAud, lastDel, lastW, lastT>>

WriteRow ==
  /\ ds # "deleted"
  /\ LET ok == ds = "active" /\ bw
     IN lastW' = <<ok, ds, bw>>
  /\ UNCHANGED <<ds, due, bw, objs, oinit, arows, dAud, rows, lastDel, lastT>>

BillFlip ==
  /\ ds # "deleted"
  /\ bw' = ~bw
  /\ UNCHANGED <<ds, due, objs, oinit, arows, dAud, rows, lastDel, lastW, lastT>>

Tamper(c) ==
  /\ ds # "deleted"
  /\ LET ok == FALSE
     IN /\ arows' = IF ok THEN 0 ELSE arows
        /\ lastT' = <<c, ok>>
  /\ UNCHANGED <<ds, due, bw, objs, oinit, dAud, rows, lastDel, lastW>>

DelAct ==
  \/ \E r \in Roles : RequestDeletion(r)
  \/ \E r \in Roles : CancelDeletion(r)
  \/ Elapse
  \/ \E o \in Objs : PurgeObject(o)
  \/ Finalize
  \/ WriteRow
  \/ BillFlip
  \/ \E c \in Callers : Tamper(c)

ReplayKept(c) ==
  /\ lastX' # NoT /\ lastX'[6] = c /\ lastX'[4] = "already_published"
  /\ xs = "ready" /\ xs' = "ready" /\ lastX'[2] = pubk
  /\ wtok[lastX'[1]] = pubk /\ wtok'[lastX'[1]] = 0 /\ obj'[pubk] = obj[pubk]

Event(e) ==
  CASE e = "redacted"          -> lastR' # NoT /\ lastR'[3] = "redacted"
    [] e = "redactLocked"      -> lastR' # NoT /\ lastR'[3] = "redacted" /\ lastR'[6]
    [] e = "redactRepeat"      -> lastR' # NoT /\ lastR'[3] = "already"
    [] e = "memberRefused"     -> lastR' # NoT /\ lastR'[1] = "member" /\ lastR'[3] = "forbidden"
    [] e = "adapterRefused"    -> lastR' # NoT /\ lastR'[1] = "adapter" /\ lastR'[3] = "forbidden"
    [] e = "ordinaryRefused"   -> lastR' # NoT /\ lastR'[3] = "not_correlated"
    [] e = "deleteLocked"      -> lastD' # NoT /\ lastD'[2] /\ lastD'[3]
    [] e = "redactClosed"      -> lastR' # NoT /\ lastR'[3] = "redacted" /\ lastR'[4] = "closed"
    [] e = "pageAll"           -> \A x \in Start : pSeen'[x] = 1
    [] e = "filtered"          -> lastA' # NoT /\ filt = "c1" /\ lastA'[3] # {} /\ pSeen'["e2"] = 0
                                    /\ pSeen'["e1"] = 1
    [] e = "foreignHidden"     -> lastA' # NoT /\ lastA'[2] /\ lastA'[3] = {} /\ "f1" \in evs
    [] e = "readerRefused"     -> lastA' # NoT /\ ~lastA'[2] /\ lastA'[1] = "adapter"
    [] e = "newerSkipped"      -> "e3" \in evs' /\ pSeen'["e3"] = 0 /\ \A x \in Start : pSeen'[x] = 1
    [] e = "downgradeClamped"  -> lastP' # NoT /\ lastP' # lastP /\ lastP'[1] # lastP'[2]
    [] e = "outOfBounds"       -> lastU' # NoT /\ lastU'[1] = "admin" /\ ~lastU'[2]
    [] e = "memberUpdate"      -> lastU' # NoT /\ lastU'[1] = "member" /\ lastU'[4] /\ ~lastU'[2]
    [] e = "teamWider"         -> lastU' # NoT /\ lastU'[2] /\ plan = "team" /\ lastU'[3] = 4
    [] e = "blobPurged"        -> sdel'["b1"] /\ ~sdel["b1"]
    [] e = "parentPurged"      -> sdel'["b2"] /\ ~sdel["b2"]
    [] e = "quarantineNamed"   -> lastRd' # NoT /\ lastRd'[3] = "quarantined"
    [] e = "youngKept"         -> lastRd' # NoT /\ lastRd'[1] = "b1" /\ lastRd'[2] = "revoked" /\ now > 0
    [] e = "purgedRevoked"     -> lastRd' # NoT /\ lastRd'[2] = "purged" /\ lastRd'[3] = "revoked"
    [] e = "extendAfterClaim"  -> lastMk' # NoT /\ lastMk'[2] /\ BAge(revAt[lastMk'[1]], now) < win["blob"]
    [] e = "msgPurged"         -> meta'["d2"] = "purged" /\ meta["d2"] = "tomb"
    [] e = "aiPurged"          -> aiRows' # aiRows
    [] e = "currentKept"       -> curM["a2"] /\ now = MaxNow /\ "a1" \notin aiRows' /\ "a2" \in aiRows'
    [] e = "exportReady"       -> xs' = "ready" /\ xs = "exporting"
    [] e = "staleRefused"      -> lastX' # NoT /\ lastX'[4] = "stale"
    [] e = "leaseReclaimed"    -> xs' = "ready" /\ tok' > 1
    [] e = "truncated"         -> xs' = "ready" /\ trunc' # {}
    [] e = "expiredRefused"    -> lastDl' # NoT /\ lastDl'[1] = "admin" /\ ~lastDl'[2] /\ lastDl'[4]
    [] e = "exportLocked"      -> lastCr' # NoT /\ lastCr'[2] /\ lastCr'[3]
    [] e = "exportExactCap"    -> xs' = "ready" /\ xs = "exporting" /\ xcap = Size(Bins) /\ trunc' = {}
    [] e = "lapsedRefused"     -> lastX' # NoT /\ lastX'[4] = "stale" /\ lastX'[2] = lastX'[3] /\ ~lastX'[5]
    [] e = "lateUpload"        -> xs = "ready" /\ xs' = "ready" /\ \E k \in Toks : k # pubk /\ obj[k] = 0 /\ obj'[k] = k
    [] e = "finishReplayKept"  -> ReplayKept("finish")
    [] e = "failReplayKept"    -> ReplayKept("fail")
    [] e = "requested"         -> ds' = "scheduled" /\ ds = "active"
    [] e = "canceled"          -> ds' = "active" /\ ds = "scheduled"
    [] e = "finalized"         -> ds' = "deleted"
    [] e = "adminRefused"      -> lastDel' # NoT /\ lastDel'[1] = "admin" /\ ~lastDel'[3]
    [] e = "lateCancel"        -> lastDel' # NoT /\ lastDel'[2] = "cancel" /\ ~lastDel'[3] /\ lastDel'[4]
                                    /\ lastDel'[1] = "owner"
    [] e = "scheduledLocked"   -> lastW' # NoT /\ ~lastW'[1] /\ lastW'[2] = "scheduled" /\ lastW'[3]
    [] e = "cancelStaysLocked" -> lastW' # NoT /\ ~lastW'[1] /\ lastW'[2] = "active" /\ dAud >= 2
    [] e = "tamperRefused"     -> lastT' # NoT /\ lastT'[1] = "postgres"
    [] e = "cancelKeepsObjects" -> ds = "scheduled" /\ ds' = "active" /\ objs' = Objs
    [] OTHER                   -> lastDel' # NoT /\ lastDel'[2] = "request" /\ lastDel'[3] /\ ~lastDel'[6]

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed # None /\ Event(armed) THEN hit \cup {armed} ELSE hit

Arm(w) ==
  /\ w \in {}
  /\ w \in ModeProbes[mode]
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, rlock, redVars, audVars, setVars, now, lastPg, bloVars, trmVars, expVars, delVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ mode = "redact" /\ RedAct
     /\ UNCHANGED <<mode, audVars, setVars, now, lastPg, bloVars, trmVars, expVars, delVars>> /\ Trace
  \/ mode = "audit" /\ AudAct
     /\ UNCHANGED <<mode, rlock, redVars, setVars, now, lastPg, bloVars, trmVars, expVars, delVars>> /\ Trace
  \/ mode = "settings" /\ SetAct
     /\ UNCHANGED <<mode, rlock, redVars, audVars, now, lastPg, bloVars, trmVars, expVars, delVars>> /\ Trace
  \/ mode = "blob" /\ BloAct
     /\ UNCHANGED <<mode, rlock, redVars, audVars, plan, lastU, lastP, trmVars, expVars, delVars>> /\ Trace
  \/ mode = "trim" /\ TrmAct
     /\ UNCHANGED <<mode, rlock, redVars, audVars, setVars, bloVars, expVars, delVars>> /\ Trace
  \/ mode = "export" /\ ExpAct
     /\ UNCHANGED <<mode, redVars, audVars, setVars, now, lastPg, bloVars, trmVars, delVars>> /\ Trace
  \/ mode = "delete" /\ DelAct
     /\ UNCHANGED <<mode, rlock, redVars, audVars, setVars, now, lastPg, bloVars, trmVars, expVars>> /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

RedactOnlyAdmin        == lastR # NoT /\ lastR[3] \in {"redacted", "already"} => lastR[1] = "admin"
RedactOnlyCorrelated   == \A m \in Msgs : blk[m] = "redacted" => Kind[m] # "ordinary"
RedactScrubsEntity     == \A m \in CMsgs : (blk[m] = "redacted") = (ent[m] = "scrubbed")
RedactClearsDerived    == \A m \in Msgs : blk[m] # "live" => ~srch[m]
RedactAuditOnce        == \A m \in Msgs : rAud[m] = IF blk[m] = "redacted" THEN 1 ELSE 0
RedactKeepsStatus      == lastR # NoT => lastR[4] = lastR[5]
RedactIgnoresLock      == lastR # NoT /\ lastR[1] = "admin" /\ Kind[lastR[2]] # "ordinary"
                            => lastR[3] \in {"redacted", "already"}
DeleteIgnoresLock      == lastD # NoT /\ lastD[1] => lastD[2]
AuditReadAdminOnly     == lastA # NoT /\ lastA[3] # {} => lastA[1] = "admin"
AuditReadScoped        == lastA # NoT => lastA[3] \subseteq Own
AuditFilterExact       == lastA # NoT /\ lastA[5] = "list" => \A e \in lastA[3] : filt = "all" \/ Chan[e] = filt
PrincipalRestored      == pk = "human"
ReaderAfterAdminCheck  == lastA # NoT /\ ~lastA[2] => lastA[4] = "human"
AuditPageOnce          == \A e \in AEv : pSeen[e] <= 1
AuditPageNoGap         == \A e \in Start : (filt = "all" \/ Chan[e] = filt) /\ Ord[e] > cur => pSeen[e] = 1
SettingsWithinBounds   == \A c \in Classes : Lo(plan, c) <= win[c] /\ win[c] <= Hi(plan, c)
RetentionAdminOnly     == lastU # NoT /\ lastU[2] => lastU[1] = "admin"
InBoundsAccepted       == lastU # NoT /\ lastU[1] = "admin" /\ lastU[4] => lastU[2]
ClampKeepsInBounds     == lastP # NoT => \A c \in Classes :
                            (Lo(lastP[3], c) <= lastP[1][c] /\ lastP[1][c] <= Hi(lastP[3], c)) => lastP[2][c] = lastP[1][c]
ClampToNearestBound    == lastP # NoT => \A c \in Classes :
                            /\ lastP[1][c] < Lo(lastP[3], c) => lastP[2][c] = Lo(lastP[3], c)
                            /\ lastP[1][c] > Hi(lastP[3], c) => lastP[2][c] = Hi(lastP[3], c)
BlobPurgeOnlyRevoked   == \A b \in Blobs : (sdel[b] \/ claim[b]) /\ Scan[b] = "clean" => revAt[b] # Never
PurgeAfterWindow       == lastPg # NoT => IF lastPg[1] = "ai" THEN lastPg[2] > lastPg[3] ELSE lastPg[2] >= lastPg[3]
StorageMatchesLive     == scnt = Cardinality({b \in Blobs : ~sdel[b]})
StorageAgrees          == \A b \in Blobs : Scan[b] = "clean" =>
                            /\ sdel[b] => ~sobj[b]
                            /\ ~sobj[b] => claim[b]
MarkFollowsClaim       == lastMk # NoT /\ claim[lastMk[1]] => lastMk[2]
ReaderNamesCause       == lastRd # NoT => ((lastRd[3] = "quarantined") = (Scan[lastRd[1]] = "quarantined"))
ReaderNamesPurged      == lastRd # NoT /\ lastRd[4] /\ Scan[lastRd[1]] = "clean" => lastRd[2] = "purged"
PurgedReadsRevoked     == lastRd # NoT /\ lastRd[2] = "purged" => lastRd[3] = "revoked"
MsgRowKept             == \A d \in DMsgs : meta[d] # "gone"
MsgPurgeOnlyDeleted    == \A d \in DMsgs : meta[d] = "purged" => delAt[d] # Never
RevisionsFollowPurge   == \A d \in DMsgs : (revs[d] = "scrubbed") = (meta[d] = "purged")
CurrentMonthKept       == \A r \in AiRows : curM[r] => r \in aiRows
CounterUntouched       == tcnt = Cardinality({r \in aiRows : curM[r]})
ExportFenced           == lastX # NoT /\ lastX[4] # "stale" => lastX[2] = lastX[3] /\ lastX[5]
ExportCreateAdminOnly  == lastCr # NoT /\ lastCr[2] => lastCr[1] = "admin"
ExportIgnoresLock      == lastCr # NoT /\ lastCr[1] = "admin" => lastCr[2]
ExportExcludesBanned   == content \cap Banned = {}
ExportComplete         == xs = "ready" => Req \subseteq content
BinsWithinCap          == Size(bins) <= xcap
ExportPrefixExact      == xs = "ready" => bins = {k \in Bins : Size({j \in Bins : Rank[j] <= Rank[k]}) <= xcap}
TruncationMarked       == xs = "ready" => trunc = Bins \ bins
ReadyBytesMatch        == xs = "ready" => pubk # 0 /\ obj[pubk] = xsha
StaleKeyRemoved        == lastX # NoT /\ lastX[4] = "stale" => obj[lastX[2]] = 0
DownloadAdminOnly      == lastDl # NoT /\ lastDl[2] => lastDl[1] = "admin"
DownloadOnlyLive       == lastDl # NoT /\ lastDl[2] => lastDl[3] = "ready" /\ ~lastDl[4]
ExpiredBlobGone        == xs = "expired" => \A k \in Toks : obj[k] = 0
ExportNotCharged       == xscnt = 0
DeletionOwnerOnly      == lastDel # NoT /\ lastDel[3] => lastDel[1] = "owner"
CancelBeforeDue        == lastDel # NoT /\ lastDel[2] = "cancel" /\ lastDel[3] => ~lastDel[4]
DeletionIgnoresLock    == lastDel # NoT /\ lastDel[1] = "owner" /\ lastDel[2] = "request" /\ lastDel[5] = "active"
                            => lastDel[3]
FinalizeAfterDue       == ds = "deleted" => due
FinalizeAfterStorage   == ds = "deleted" => objs = {}
ObjectsKeptInGrace     == ds = "active" \/ (ds = "scheduled" /\ ~due) => objs = oinit
DeletedHasNoRows       == ds = "deleted" => ~rows /\ arows = 0
AuditImmutable         == lastT # NoT => ~lastT[2]
AuditKeptUntilFinal    == ds # "deleted" => arows = 1 + dAud
ScheduledLocksWrites   == lastW # NoT /\ lastW[1] => lastW[2] = "active"
CancelRestoresWrites   == lastW # NoT /\ lastW[2] = "active" /\ lastW[3] => lastW[1]
BillingLockKept        == lastW # NoT /\ lastW[1] => lastW[3]

Witness(w)                 == armed # w \/ w \notin hit
WitnessRedacted            == Witness("redacted")
WitnessRedactLocked        == Witness("redactLocked")
WitnessRedactRepeat        == Witness("redactRepeat")
WitnessMemberRefused       == Witness("memberRefused")
WitnessAdapterRefused      == Witness("adapterRefused")
WitnessOrdinaryRefused     == Witness("ordinaryRefused")
WitnessDeleteLocked        == Witness("deleteLocked")
WitnessRedactClosed        == Witness("redactClosed")
WitnessPageAll             == Witness("pageAll")
WitnessFiltered            == Witness("filtered")
WitnessForeignHidden       == Witness("foreignHidden")
WitnessReaderRefused       == Witness("readerRefused")
WitnessNewerSkipped        == Witness("newerSkipped")
WitnessDowngradeClamped    == Witness("downgradeClamped")
WitnessOutOfBounds         == Witness("outOfBounds")
WitnessMemberUpdate        == Witness("memberUpdate")
WitnessTeamWider           == Witness("teamWider")
WitnessBlobPurged          == Witness("blobPurged")
WitnessParentPurged        == Witness("parentPurged")
WitnessQuarantineNamed     == Witness("quarantineNamed")
WitnessYoungKept           == Witness("youngKept")
WitnessPurgedRevoked       == Witness("purgedRevoked")
WitnessExtendAfterClaim    == Witness("extendAfterClaim")
WitnessMsgPurged           == Witness("msgPurged")
WitnessAiPurged            == Witness("aiPurged")
WitnessCurrentKept         == Witness("currentKept")
WitnessExportReady         == Witness("exportReady")
WitnessStaleRefused        == Witness("staleRefused")
WitnessLeaseReclaimed      == Witness("leaseReclaimed")
WitnessTruncated           == Witness("truncated")
WitnessExpiredRefused      == Witness("expiredRefused")
WitnessExportLocked        == Witness("exportLocked")
WitnessExportExactCap      == Witness("exportExactCap")
WitnessLapsedRefused       == Witness("lapsedRefused")
WitnessLateUpload          == Witness("lateUpload")
WitnessFinishReplayKept    == Witness("finishReplayKept")
WitnessFailReplayKept      == Witness("failReplayKept")
WitnessRequested           == Witness("requested")
WitnessCanceled            == Witness("canceled")
WitnessFinalized           == Witness("finalized")
WitnessAdminRefused        == Witness("adminRefused")
WitnessLateCancel          == Witness("lateCancel")
WitnessScheduledLocked     == Witness("scheduledLocked")
WitnessCancelStaysLocked   == Witness("cancelStaysLocked")
WitnessTamperRefused       == Witness("tamperRefused")
WitnessCancelKeepsObjects  == Witness("cancelKeepsObjects")
WitnessRequestLocked       == Witness("requestLocked")
=============================================================================
