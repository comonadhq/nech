--------------------------- MODULE B18McpSubscriptions ---------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxEv, MaxSubs, MaxConn

None     == "none"
NoT      == <<>>
Modes    == {"bind", "live", "resume"}

Prs      == {"a", "b"}
Kinds    == {"post", "get", "delete"}
Answers  == {"401", "403", "404", "409", "ok"}
SStates  == {"none", "active", "closed"}
Closers  == Prs \cup {None, "server"}

Res      == {"inbox", "conv", "thread", "hidden", "missing"}
SubRes   == {"inbox", "conv", "thread"}
SubAns   == {"ok", "cap", "notfound", "forbidden"}
StStates == {"down", "replay", "open"}
Vias     == {"live", "replay"}

Probes   == {"foreign", "conflict", "deleted", "reopened", "live", "capped", "hidden",
             "teardown", "coalesced", "replayed", "dropped", "resumed"}

VARIABLES mode, sst, act,
          sown, gs, lastReq, closer, initAct, srvClose,
          mem, subs, vq, vin, ring, nid, nchg, hist, owed,
          wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv,
          armed, hit

bindVars == <<sown, gs, lastReq, closer, initAct, srvClose>>
subVars  == <<mem, subs, vq, vin, ring, nid, nchg, hist, owed,
              wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>
vars     == <<mode, sst, act, bindVars, subVars, armed, hit>>

RingSet == {ring[i] : i \in 1..Len(ring)}

Readable(r)    == act["a"] /\ (r = "inbox" \/ (r \in {"conv", "thread"} /\ mem))
CheckAccess(r) == act["a"] /\ (r = "inbox" \/ (r \in {"conv", "thread"} /\ mem))
Fresh(i)       == i > rL /\ \A g \in got : g[1] < i

TypeOK ==
  /\ mode \in Modes /\ sst \in SStates /\ act \in [Prs -> BOOLEAN]
  /\ sown \in Prs \cup {None} /\ gs \in BOOLEAN /\ closer \in Closers
  /\ lastReq \in {NoT} \cup (BOOLEAN \X BOOLEAN \X BOOLEAN \X Kinds \X BOOLEAN \X Answers \X BOOLEAN)
  /\ initAct \in {NoT} \cup (BOOLEAN \X Prs)
  /\ srvClose \in {NoT} \cup (BOOLEAN \X BOOLEAN)
  /\ mem \in BOOLEAN /\ subs \subseteq Res /\ vq \subseteq SubRes /\ owed \subseteq SubRes
  /\ vin \in {NoT} \cup (SubRes \X BOOLEAN \X BOOLEAN)
  /\ \A i \in 1..Len(ring) : ring[i] \in (1..MaxEv) \X SubRes \X BOOLEAN
  /\ nid \in 1..(MaxEv + 1) /\ nchg \in 0..MaxEv
  /\ hist \subseteq (1..MaxEv) \X SubRes
  /\ \A i \in 1..Len(wire) : wire[i] \in 1..MaxEv
  /\ cli \in 0..MaxEv /\ st \in StStates /\ conn \in 0..MaxConn
  /\ rL \in 0..MaxEv /\ rcur \in 0..MaxEv
  /\ rsnap \in {NoT} \cup ((1..MaxEv) \X SubRes \X BOOLEAN \X BOOLEAN)
  /\ got \subseteq (1..MaxEv) \X SubRes
  /\ lastDel \in {NoT} \cup (Vias \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ lastSub \in {NoT} \cup (BOOLEAN \X SubAns \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ lastAdv \in BOOLEAN
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ sst = IF mode = "bind" THEN "none" ELSE "active"
  /\ act = [p \in Prs |-> TRUE]
  /\ sown = IF mode = "bind" THEN None ELSE "a"
  /\ gs = FALSE /\ lastReq = NoT /\ closer = None /\ initAct = NoT /\ srvClose = NoT
  /\ mem = TRUE
  /\ subs = IF mode = "resume" THEN {"inbox", "conv"} ELSE {}
  /\ vq = {} /\ vin = NoT
  /\ ring = <<>> /\ nid = 1 /\ nchg = 0 /\ hist = {} /\ owed = {}
  /\ wire = <<>> /\ cli = 0
  /\ st = IF mode = "live" THEN "open" ELSE "down"
  /\ conn = 0 /\ rL = 0 /\ rcur = 0 /\ rsnap = NoT
  /\ got = {} /\ lastDel = NoT /\ lastSub = NoT /\ lastAdv = TRUE
  /\ armed = None /\ hit = {}

Initialize(p) ==
  /\ sst = "none" /\ act[p]
  /\ sst' = "active" /\ sown' = p
  /\ initAct' = <<act[p], p>>
  /\ UNCHANGED <<act, gs, lastReq, closer, srvClose>>

Req(p, k) ==
  /\ sst # "none"
  /\ LET ans == IF ~act[p] THEN "401"
                ELSE IF sst # "active" \/ sown # p THEN "404"
                ELSE IF k = "get" /\ gs THEN "409"
                ELSE "ok"
         ends == k = "delete" /\ ans = "ok"
     IN /\ gs' = IF k = "get" /\ ans = "ok" THEN TRUE ELSE IF ends THEN FALSE ELSE gs
        /\ sst' = IF ends THEN "closed" ELSE sst
        /\ closer' = IF ends THEN p ELSE closer
        /\ lastReq' = <<sown = p, act[p], sst = "active", k, gs, ans, gs' = gs /\ sst' = sst>>
  /\ UNCHANGED <<act, sown, initAct, srvClose>>

BRevoke(p) ==
  /\ act[p]
  /\ act' = [act EXCEPT ![p] = FALSE]
  /\ UNCHANGED <<sst, sown, gs, lastReq, closer, initAct, srvClose>>

BTeardown ==
  /\ sst = "active" /\ ~act[sown]
  /\ sst' = "closed"
  /\ gs' = FALSE
  /\ closer' = "server"
  /\ srvClose' = <<act[sown], gs>>
  /\ UNCHANGED <<act, sown, lastReq, initAct>>

BDrop ==
  /\ gs
  /\ gs' = FALSE
  /\ UNCHANGED <<sst, act, sown, lastReq, closer, initAct, srvClose>>

BIdle ==
  /\ sst = "active" /\ ~gs
  /\ sst' = "closed" /\ closer' = "server"
  /\ srvClose' = <<act[sown], gs>>
  /\ UNCHANGED <<act, sown, gs, lastReq, initAct>>

BindAct ==
  /\ mode = "bind"
  /\ \/ \E p \in Prs : Initialize(p) \/ BRevoke(p)
     \/ \E p \in Prs, k \in Kinds : Req(p, k)
     \/ BTeardown \/ BDrop \/ BIdle
  /\ UNCHANGED <<mode, subVars>>

Subscribe(r) ==
  /\ mode = "live" /\ sst = "active" /\ act["a"]
  /\ LET ans == IF ~CheckAccess(r) THEN "notfound"
                ELSE IF r \in subs THEN "ok"
                ELSE IF Cardinality(subs) >= MaxSubs THEN "cap"
                ELSE "ok"
     IN /\ subs' = IF ans = "ok" THEN subs \cup {r} ELSE subs
        /\ lastSub' = <<Readable(r), ans, r \in subs', r \in subs, Cardinality(subs) < MaxSubs>>
  /\ UNCHANGED <<sst, act, mem, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastAdv>>

Unsubscribe(r) ==
  /\ sst = "active" /\ act["a"] /\ r \in subs
  /\ subs' = subs \ {r}
  /\ ring' = SelectSeq(ring, LAMBDA x : x[2] # r)
  /\ owed' = owed \ {r}
  /\ UNCHANGED <<sst, act, mem, vq, vin, nid, nchg, hist,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

Change(r) ==
  /\ nchg < MaxEv
  /\ nchg' = nchg + 1
  /\ vq' = IF sst = "active" /\ r \in subs THEN vq \cup {r} ELSE vq
  /\ owed' = IF sst # "active" THEN owed ELSE owed \cup ({r} \cap subs)
  /\ UNCHANGED <<sst, act, mem, subs, vin, ring, nid, hist,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

VerifyRead(r) ==
  /\ sst = "active" /\ vin = NoT /\ r \in vq
  /\ vin' = <<r, CheckAccess(r), Readable(r)>>
  /\ vq' = vq \ {r}
  /\ UNCHANGED <<sst, act, mem, subs, ring, nid, nchg, hist, owed,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

VerifyApply ==
  /\ vin # NoT
  /\ LET r   == vin[1]
         ok  == vin[2] /\ r \in subs
         ent == <<nid, r, FALSE>>
         out == ok /\ st = "open"
     IN /\ ring' = IF ok THEN Append(SelectSeq(ring, LAMBDA x : x[2] # r), ent) ELSE ring
        /\ hist' = IF ok THEN hist \cup {<<nid, r>>} ELSE hist
        /\ nid' = IF ok THEN nid + 1 ELSE nid
        /\ wire' = IF out THEN Append(wire, nid) ELSE wire
        /\ got' = IF out THEN got \cup {<<nid, r>>} ELSE got
        /\ owed' = IF out THEN owed \ {r} ELSE owed
        /\ lastDel' = IF Len(wire') > Len(wire)
                      THEN <<"live", vin[3], vin[1] \in subs, sst = "active", Fresh(nid)>>
                      ELSE lastDel
  /\ vin' = NoT
  /\ UNCHANGED <<sst, act, mem, subs, vq, nchg, cli, st, conn, rL, rcur, rsnap, lastSub, lastAdv>>

Recv ==
  /\ mode = "resume" /\ wire # <<>>
  /\ cli' = Head(wire)
  /\ wire' = Tail(wire)
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

Disconnect ==
  /\ mode = "resume" /\ st # "down"
  /\ st' = "down"
  /\ wire' = <<>>
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 cli, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

ReplayStart ==
  /\ mode = "resume" /\ sst = "active" /\ act["a"] /\ st = "down"
  /\ conn < MaxConn
  /\ st' = "replay" /\ conn' = conn + 1
  /\ rL' = cli /\ rcur' = cli /\ got' = {} /\ rsnap' = NoT
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, lastDel, lastSub, lastAdv>>

ReplayRead ==
  /\ sst = "active" /\ st = "replay" /\ rsnap = NoT
  /\ \E e \in RingSet :
       /\ e[1] > rcur
       /\ \A y \in RingSet : y[1] > rcur => e[1] <= y[1]
       /\ rsnap' = <<e[1], e[2], CheckAccess(e[2]), Readable(e[2])>>
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, st, conn, rL, rcur, got, lastDel, lastSub, lastAdv>>

ReplaySend ==
  /\ st = "replay" /\ rsnap # NoT
  /\ LET ok == rsnap[3] /\ rsnap[2] \in subs
     IN /\ wire' = IF ok THEN Append(wire, rsnap[1]) ELSE wire
        /\ got' = IF ok THEN got \cup {<<rsnap[1], rsnap[2]>>} ELSE got
        /\ owed' = IF ok THEN owed \ {rsnap[2]} ELSE owed
        /\ rcur' = rsnap[1]
        /\ lastDel' = IF Len(wire') > Len(wire)
                      THEN <<"replay", rsnap[4], rsnap[2] \in subs, sst = "active", Fresh(rsnap[1])>>
                      ELSE lastDel
        /\ lastAdv' = (rcur' > rcur)
  /\ rsnap' = NoT
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist,
                 cli, st, conn, rL, lastSub>>

ReplayEnd ==
  /\ sst = "active" /\ st = "replay" /\ rsnap = NoT
  /\ ~\E e \in RingSet : e[1] > rcur
  /\ st' = "open"
  /\ UNCHANGED <<sst, act, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

Leave ==
  /\ mem
  /\ mem' = FALSE
  /\ UNCHANGED <<sst, act, subs, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

Revoke ==
  /\ act["a"]
  /\ act' = [act EXCEPT !["a"] = FALSE]
  /\ UNCHANGED <<sst, mem, subs, vq, vin, ring, nid, nchg, hist, owed,
                 wire, cli, st, conn, rL, rcur, rsnap, got, lastDel, lastSub, lastAdv>>

Teardown ==
  /\ sst = "active" /\ ~act["a"]
  /\ sst' = "closed"
  /\ subs' = {} /\ vq' = {}
  /\ ring' = <<>>
  /\ st' = "down" /\ wire' = <<>>
  /\ UNCHANGED <<act, mem, vin, nid, nchg, hist, owed, cli, conn, rL, rcur, rsnap, got,
                 lastDel, lastSub, lastAdv>>

SubAct ==
  /\ mode # "bind"
  /\ \/ \E r \in Res : Subscribe(r)
     \/ \E r \in SubRes : Unsubscribe(r) \/ Change(r) \/ VerifyRead(r)
     \/ VerifyApply \/ Recv \/ Disconnect \/ ReplayStart \/ ReplayRead \/ ReplaySend
     \/ ReplayEnd \/ Leave \/ Revoke \/ Teardown
  /\ UNCHANGED <<mode, bindVars>>

Event(e) ==
  CASE e = "foreign"   -> lastReq' # NoT /\ lastReq'[2] /\ ~lastReq'[1] /\ lastReq'[6] = "404"
    [] e = "conflict"  -> lastReq' # NoT /\ lastReq'[6] = "409"
    [] e = "deleted"   -> closer = None /\ closer' \in Prs
    [] e = "reopened"  -> ~gs /\ gs' /\ lastReq # NoT /\ lastReq[4] = "get" /\ lastReq[6] = "ok"
    [] e = "live"      -> st = "open" /\ Len(wire') > Len(wire)
    [] e = "capped"    -> lastSub' # NoT /\ lastSub'[2] = "cap"
    [] e = "hidden"    -> lastSub' # NoT /\ ~lastSub'[1] /\ lastSub'[2] = "notfound"
    [] e = "teardown"  -> mode # "bind" /\ sst = "active" /\ sst' = "closed" /\ st = "open"
    [] e = "coalesced" -> nid' > nid /\ Len(ring') = Len(ring)
    [] e = "replayed"  -> st = "replay" /\ Len(wire') > Len(wire)
    [] e = "dropped"   -> /\ st = "replay" /\ rsnap # NoT /\ ~rsnap[3] /\ act["a"]
                          /\ rcur' > rcur /\ wire' = wire
    [] OTHER           -> st = "replay" /\ st' = "open" /\ got # {}

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed = None THEN hit ELSE hit \cup {e \in Probes : Event(e)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, sst, act, bindVars, subVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ (BindAct \/ SubAct) /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

InitAuthenticated     == initAct # NoT => initAct[1]
OwnerIsOpener         == initAct # NoT => sown = initAct[2]
AuthFirst             == lastReq # NoT /\ ~lastReq[2] => lastReq[6] = "401"
ForeignGets404        == lastReq # NoT /\ lastReq[2] /\ ~lastReq[1] => lastReq[6] = "404"
ClosedGets404         == lastReq # NoT /\ lastReq[2] /\ ~lastReq[3] => lastReq[6] = "404"
OneStream             == lastReq # NoT /\ lastReq[1] /\ lastReq[2] /\ lastReq[3]
                           /\ lastReq[4] = "get" /\ lastReq[5] => lastReq[6] = "409"
OwnerServed           == lastReq # NoT /\ lastReq[1] /\ lastReq[2] /\ lastReq[3]
                           /\ ~(lastReq[4] = "get" /\ lastReq[5]) => lastReq[6] = "ok"
DeleteEnds            == lastReq # NoT /\ lastReq[4] = "delete" /\ lastReq[6] = "ok" => sst = "closed"
ClosedHasNoStream     == sst = "closed" => ~gs
OnlyOwnerDeletes      == closer \in Prs => closer = sown
RejectedKeepsState    == lastReq # NoT /\ lastReq[6] # "ok" => lastReq[7]
ServerCloseJustified  == srvClose # NoT => ~srvClose[1] \/ ~srvClose[2]

NoHiddenSubscription  == subs \subseteq SubRes
SubscribeNoOracle     == lastSub # NoT /\ ~lastSub[1] => lastSub[2] = "notfound"
SubscribeHonest       == lastSub # NoT /\ lastSub[2] = "ok" => lastSub[3]
SubscribeIdempotent   == lastSub # NoT /\ lastSub[1] /\ lastSub[4] => lastSub[2] = "ok"
SubscribeBelowCap     == lastSub # NoT /\ lastSub[1] /\ lastSub[5] => lastSub[2] = "ok"
SubsWithinCap         == Cardinality(subs) <= MaxSubs
PointerOnlyStore      == \A e \in RingSet : ~e[3]
LiveOnlyAuthorized    == lastDel # NoT /\ lastDel[1] = "live" =>
                           lastDel[2] /\ lastDel[3] /\ lastDel[4]
ReplayOnlyAuthorized  == lastDel # NoT /\ lastDel[1] = "replay" =>
                           lastDel[2] /\ lastDel[3] /\ lastDel[4]
NoDuplicateOrReorder  == lastDel # NoT => lastDel[5]
ReplayAdvances        == lastAdv
StreamMatchesRecord   == /\ st = "down" => wire = <<>>
                         /\ \A i \in 1..Len(wire) :
                              /\ wire[i] > (IF i = 1 THEN cli ELSE wire[i - 1])
                              /\ \E g \in got : g[1] = wire[i]
                         /\ st # "down" => \A g \in got : g[1] <= cli \/ \E i \in 1..Len(wire) : wire[i] = g[1]
TeardownClears        == sst = "closed" => subs = {} /\ vq = {} /\ ring = <<>> /\ st = "down"
RingBounded           == /\ \A e \in RingSet : e[2] \in subs
                         /\ \A i, j \in 1..Len(ring) : i # j => ring[i][2] # ring[j][2]
NoMissedChange        == st = "open" /\ vq = {} /\ vin = NoT =>
                           \A r \in owed : ~(Readable(r) /\ r \in subs)
Covered(h) ==
  \/ \E g \in got : g[2] = h[2] /\ g[1] >= h[1]
  \/ h[2] \in vq
  \/ vin # NoT /\ vin[1] = h[2]
ReconnectCovers       == st = "open" =>
                           \A h \in hist : h[1] > rL /\ Readable(h[2]) /\ h[2] \in subs => Covered(h)

Witness(w)       == armed # w \/ w \notin hit
WitnessForeign   == Witness("foreign")
WitnessConflict  == Witness("conflict")
WitnessDeleted   == Witness("deleted")
WitnessReopened  == Witness("reopened")
WitnessLive      == Witness("live")
WitnessCapped    == Witness("capped")
WitnessHidden    == Witness("hidden")
WitnessTeardown  == Witness("teardown")
WitnessCoalesced == Witness("coalesced")
WitnessReplayed  == Witness("replayed")
WitnessDropped   == Witness("dropped")
WitnessResumed   == Witness("resumed")
=============================================================================
