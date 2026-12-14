---------------------------- MODULE B16SurfaceCli ----------------------------
EXTENDS Naturals

CONSTANTS MaxReq, MaxEpoch, MaxVer

None        == "none"
Modes       == {"mention", "list", "write", "stream", "lease"}

Parts       == {"p1", "p2", "p3"}
Members     == {"p1", "p2"}
Handles     == {"a", "b", "c", "d"}
TypedToks   == {"a", "c"}
TypedIds    == {"p2", "p3"}
IdTok       == "id"
StartHandle == [p \in Parts |-> CASE p = "p1" -> "a" [] p = "p2" -> "b" [] OTHER -> "c"]

Filters     == {"f1", "f2"}
ReqIds      == 1..MaxReq
Reqs        == [id : ReqIds, f : Filters, cur : Filters \cup {None}]

Keys        == {"k1", "k2"}
Vers        == 0..MaxVer
NoVer       == MaxVer + 1
Outcomes    == {"idle", "ok", "ambiguous"}

Scopes      == {"messages", "memory"}
Conns       == {"open", "closed", "terminal"}

Procs       == {"w1", "w2", "w3"}
Owner       == [w \in Procs |-> IF w = "w3" THEN "q" ELSE "p"]
Epochs      == 0..MaxEpoch
ReqStates   == {"requested", "accepted", "done"}

Probes      == {"link", "idlink", "page", "conflict", "replay", "drop",
                "stale", "reclaim", "release", "respond"}

VARIABLES mode,
          handle, sent, toks, ids, stored, links, snap, sentAs, rendered,
          filter, latest, since, inflight, shown, shownId, cursor, cursorFrom, applied,
          key, attempts, done, effects, outcome,
          ver, seen, draft, authored, banner, accepted,
          live, queue, conn, deliveryLog, stopped, terminalSeen,
          status, epoch, assignee, held, receipt, claimedBy, responses, releases,
          armed, hit

mentionVars == <<handle, sent, toks, ids, stored, links, snap, sentAs, rendered>>
listVars    == <<filter, latest, since, inflight, shown, shownId, cursor, cursorFrom, applied>>
writeVars   == <<key, attempts, done, effects, outcome,
                 ver, seen, draft, authored, banner, accepted>>
streamVars  == <<live, queue, conn, deliveryLog, stopped, terminalSeen>>
leaseVars   == <<status, epoch, assignee, held, receipt, claimedBy, responses, releases>>
ghostVars   == <<armed, hit>>
vars        == <<mode, mentionVars, listVars, writeVars, streamVars, leaseVars, ghostVars>>

Delivered   == {d[1] : d \in deliveryLog}

TypeOK ==
  /\ mode \in Modes
  /\ handle \in [Parts -> Handles] /\ snap \in [Parts -> Handles] /\ sentAs \in [Parts -> Handles]
  /\ sent \in BOOLEAN /\ rendered \in BOOLEAN /\ toks \subseteq TypedToks /\ ids \subseteq TypedIds
  /\ stored \subseteq Parts /\ links \subseteq ((Handles \cup {IdTok}) \X Parts)
  /\ filter \in Filters /\ latest \in ReqIds /\ since \in ReqIds /\ inflight \subseteq Reqs
  /\ shown \in Filters \cup {None} /\ shownId \in 0..MaxReq
  /\ cursor \in Filters \cup {None} /\ cursorFrom \in 0..MaxReq
  /\ applied \subseteq (ReqIds \X ReqIds)
  /\ key \in Keys /\ attempts \subseteq Keys /\ done \subseteq Keys
  /\ effects \in 0..2 /\ outcome \in Outcomes
  /\ ver \in Vers /\ seen \in Vers /\ draft \in Vers \cup {NoVer} /\ authored \in Vers \cup {NoVer}
  /\ banner \in Vers \cup {NoVer} /\ accepted \subseteq (Vers \X Vers)
  /\ live \subseteq Scopes /\ queue \subseteq Scopes /\ conn \in Conns
  /\ deliveryLog \subseteq (Scopes \X BOOLEAN \X BOOLEAN) /\ stopped \in BOOLEAN
  /\ terminalSeen \in BOOLEAN
  /\ status \in ReqStates /\ epoch \in Epochs /\ assignee \in {"p", "q", None}
  /\ held \in [Procs -> Epochs] /\ receipt \in [Procs -> Epochs]
  /\ claimedBy \in [Epochs -> Procs \cup {None}]
  /\ responses \subseteq (Procs \X Epochs \X Epochs \X BOOLEAN)
  /\ releases \subseteq (Procs \X Epochs \X Epochs \X BOOLEAN)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ handle = StartHandle /\ sent = FALSE /\ toks = {} /\ ids = {} /\ stored = {}
  /\ links = {} /\ snap = StartHandle /\ sentAs = StartHandle /\ rendered = FALSE
  /\ filter = "f1" /\ latest = 1 /\ since = 1
  /\ inflight = {[id |-> 1, f |-> "f1", cur |-> None]}
  /\ shown = None /\ shownId = 0 /\ cursor = None /\ cursorFrom = 0 /\ applied = {}
  /\ key = "k1" /\ attempts = {} /\ done = {} /\ effects = 0 /\ outcome = "idle"
  /\ ver = 0 /\ seen = 0 /\ draft = NoVer /\ authored = NoVer /\ banner = NoVer /\ accepted = {}
  /\ live = Scopes /\ queue = {} /\ conn = "open" /\ deliveryLog = {} /\ stopped = FALSE
  /\ terminalSeen = FALSE
  /\ status = "requested" /\ epoch = 0 /\ assignee = None
  /\ held = [w \in Procs |-> 0] /\ receipt = [w \in Procs |-> 0]
  /\ claimedBy = [e \in Epochs |-> None] /\ responses = {} /\ releases = {}
  /\ armed = None /\ hit = {}

Send(T, I) ==
  /\ mode = "mention" /\ ~sent /\ T \cup I # {}
  /\ sent' = TRUE /\ toks' = T /\ ids' = I /\ sentAs' = handle
  /\ stored' = {p \in Members : handle[p] \in T} \cup (I \cap Members)
  /\ UNCHANGED <<handle, links, snap, rendered>>

Rename(p, h) ==
  /\ mode = "mention"
  /\ h \notin {handle[x] : x \in Parts}
  /\ handle' = [handle EXCEPT ![p] = h]
  /\ UNCHANGED <<sent, toks, ids, stored, links, snap, sentAs, rendered>>

Render ==
  /\ mode = "mention" /\ sent
  /\ links' = {l \in Handles \X Parts : l[1] \in toks /\ l[2] \in stored /\ handle[l[2]] = l[1]}
              \cup {l \in {IdTok} \X Parts : l[2] \in ids /\ l[2] \in stored}
  /\ snap' = handle /\ rendered' = TRUE
  /\ UNCHANGED <<handle, sent, toks, ids, stored, sentAs>>

MentionAct ==
  /\ \/ \E T \in SUBSET TypedToks, I \in SUBSET TypedIds : Send(T, I)
     \/ \E p \in Members, h \in Handles : Rename(p, h)
     \/ Render
  /\ UNCHANGED <<mode, listVars, writeVars, streamVars, leaseVars>>

ChangeFilter(f) ==
  /\ mode = "list" /\ f # filter /\ latest < MaxReq
  /\ filter' = f /\ shown' = None /\ shownId' = 0
  /\ latest' = latest + 1 /\ since' = latest + 1
  /\ inflight' = inflight \cup {[id |-> latest + 1, f |-> f, cur |-> None]}
  /\ cursor' = None /\ cursorFrom' = 0
  /\ UNCHANGED applied

NextPage ==
  /\ mode = "list" /\ cursor # None /\ latest < MaxReq
  /\ latest' = latest + 1
  /\ inflight' = inflight \cup {[id |-> latest + 1, f |-> filter, cur |-> cursor]}
  /\ UNCHANGED <<filter, since, shown, shownId, cursor, cursorFrom, applied>>

Arrive(r) ==
  /\ mode = "list" /\ r \in inflight
  /\ inflight' = inflight \ {r}
  /\ IF r.id = latest
       THEN shown' = r.f /\ shownId' = r.id /\ cursor' = r.f /\ cursorFrom' = r.id
       ELSE UNCHANGED <<shown, shownId, cursor, cursorFrom>>
  /\ applied' = IF <<shown', shownId', cursor', cursorFrom'>> = <<shown, shownId, cursor, cursorFrom>>
                  THEN applied
                  ELSE applied \cup {<<r.id, latest>>}
  /\ UNCHANGED <<filter, latest, since>>

ListAct ==
  /\ \/ \E f \in Filters : ChangeFilter(f)
     \/ NextPage
     \/ \E r \in inflight : Arrive(r)
  /\ UNCHANGED <<mode, mentionVars, writeVars, streamVars, leaseVars>>

Submit ==
  /\ mode = "write" /\ outcome = "idle"
  /\ attempts' = attempts \cup {key}
  /\ \/ /\ key \notin done
        /\ done' = done \cup {key} /\ effects' = effects + 1
        /\ outcome' \in {"ok", "ambiguous"}
     \/ /\ key \in done
        /\ outcome' = "ok" /\ UNCHANGED <<done, effects>>
     \/ /\ outcome' = "ambiguous" /\ UNCHANGED <<done, effects>>
  /\ UNCHANGED <<key, ver, seen, draft, authored, banner, accepted>>

Retry ==
  /\ mode = "write" /\ outcome = "ambiguous"
  /\ outcome' = "idle"
  /\ key' = key
  /\ UNCHANGED <<attempts, done, effects, ver, seen, draft, authored, banner, accepted>>

OtherWrite ==
  /\ mode = "write" /\ ver < MaxVer
  /\ ver' = ver + 1
  /\ UNCHANGED <<key, attempts, done, effects, outcome, seen, draft, authored, banner, accepted>>

View ==
  /\ mode = "write" /\ seen # ver
  /\ seen' = ver
  /\ UNCHANGED <<key, attempts, done, effects, outcome, ver, draft, authored, banner, accepted>>

Author ==
  /\ mode = "write" /\ draft = NoVer /\ banner = NoVer
  /\ draft' = seen /\ authored' = seen
  /\ UNCHANGED <<key, attempts, done, effects, outcome, ver, seen, banner, accepted>>

Save ==
  /\ mode = "write" /\ draft # NoVer /\ banner = NoVer
  /\ IF draft = ver
       THEN /\ ver < MaxVer
            /\ ver' = ver + 1 /\ seen' = ver + 1
            /\ accepted' = accepted \cup {<<draft, authored>>}
            /\ draft' = NoVer /\ authored' = NoVer
            /\ UNCHANGED banner
       ELSE /\ banner' = ver
            /\ UNCHANGED <<ver, seen, accepted, draft, authored>>
  /\ UNCHANGED <<key, attempts, done, effects, outcome>>

Recover ==
  /\ mode = "write" /\ banner # NoVer
  /\ seen' = ver
  /\ draft' = ver
  /\ authored' = seen'
  /\ banner' = NoVer
  /\ UNCHANGED <<key, attempts, done, effects, outcome, ver, accepted>>

WriteAct ==
  /\ \/ Submit \/ Retry \/ OtherWrite \/ View \/ Author \/ Save \/ Recover
  /\ UNCHANGED <<mode, mentionVars, listVars, streamVars, leaseVars>>

Emit(s) ==
  /\ mode = "stream" /\ conn = "open" /\ s \in live /\ s \notin queue /\ s \notin Delivered
  /\ queue' = queue \cup {s}
  /\ UNCHANGED <<live, conn, deliveryLog, stopped, terminalSeen>>

Revoke(s) ==
  /\ mode = "stream" /\ s \in live
  /\ live' = live \ {s}
  /\ terminalSeen' = (terminalSeen \/ (s = "messages" /\ conn = "open"))
  /\ IF s = "messages" /\ conn = "open"
       THEN conn' = "terminal" /\ stopped' = TRUE /\ queue' = {}
       ELSE UNCHANGED <<conn, stopped, queue>>
  /\ UNCHANGED deliveryLog

Regrant(s) ==
  /\ mode = "stream" /\ s \notin live
  /\ live' = live \cup {s}
  /\ UNCHANGED <<queue, conn, deliveryLog, stopped, terminalSeen>>

Drain(s) ==
  /\ mode = "stream" /\ conn = "open" /\ s \in queue
  /\ queue' = queue \ {s}
  /\ IF s \in live
       THEN deliveryLog' = deliveryLog \cup {<<s, s \in live, ~terminalSeen>>}
       ELSE UNCHANGED deliveryLog
  /\ UNCHANGED <<live, conn, stopped, terminalSeen>>

Disconnect ==
  /\ mode = "stream" /\ conn = "open"
  /\ conn' = "closed"
  /\ UNCHANGED <<live, queue, deliveryLog, stopped, terminalSeen>>

Reconnect ==
  /\ mode = "stream" /\ conn = "closed"
  /\ terminalSeen' = (terminalSeen \/ "messages" \notin live)
  /\ IF "messages" \in live
       THEN conn' = "open" /\ UNCHANGED stopped
       ELSE /\ conn' = "terminal"
            /\ stopped' = TRUE
  /\ UNCHANGED <<live, queue, deliveryLog>>

StreamAct ==
  /\ \/ \E s \in Scopes : Emit(s) \/ Revoke(s) \/ Regrant(s) \/ Drain(s)
     \/ Disconnect \/ Reconnect
  /\ UNCHANGED <<mode, mentionVars, listVars, writeVars, leaseVars>>

Fenced(w, t) == status = "accepted" /\ assignee = Owner[w] /\ t = epoch

Claim(w) ==
  /\ mode = "lease" /\ status = "requested" /\ epoch < MaxEpoch
  /\ status' = "accepted" /\ epoch' = epoch + 1 /\ assignee' = Owner[w]
  /\ receipt' = [receipt EXCEPT ![w] = epoch + 1]
  /\ claimedBy' = [claimedBy EXCEPT ![epoch + 1] = w]
  /\ UNCHANGED <<held, responses, releases>>

Expire ==
  /\ mode = "lease" /\ status = "accepted"
  /\ status' = "requested" /\ assignee' = None
  /\ UNCHANGED <<epoch, held, receipt, claimedBy, responses, releases>>

Release(w) ==
  /\ mode = "lease" /\ Fenced(w, held[w])
  /\ status' = "requested" /\ assignee' = None
  /\ releases' = releases \cup {<<w, held[w], epoch, status = "accepted" /\ assignee = Owner[w]>>}
  /\ UNCHANGED <<epoch, held, receipt, claimedBy, responses>>

Respond(w) ==
  /\ mode = "lease" /\ status = "accepted" /\ assignee = Owner[w]
  /\ held[w] = epoch
  /\ status' = "done"
  /\ responses' = responses \cup {<<w, held[w], epoch, status = "accepted" /\ assignee = Owner[w]>>}
  /\ UNCHANGED <<epoch, assignee, held, receipt, claimedBy, releases>>

ResolveLeaseToken(w) ==
  /\ mode = "lease" /\ receipt[w] > 0
  /\ held' = [held EXCEPT ![w] = receipt[w]]
  /\ UNCHANGED <<status, epoch, assignee, receipt, claimedBy, responses, releases>>

LeaseAct ==
  /\ \/ \E w \in Procs : Claim(w) \/ Respond(w) \/ Release(w) \/ ResolveLeaseToken(w)
     \/ Expire
  /\ UNCHANGED <<mode, mentionVars, listVars, writeVars, streamVars>>

Event(e) ==
  CASE e = "link"     -> links' # {}
    [] e = "idlink"   -> \E l \in links' : l[1] = IdTok
    [] e = "page"     -> \E r \in inflight : r.cur # None /\ r.id = latest /\ r \notin inflight'
    [] e = "conflict" -> banner = NoVer /\ banner' # NoVer
    [] e = "replay"   -> key \in done /\ outcome = "idle" /\ outcome' = "ok" /\ effects' = effects
    [] e = "drop"     -> \E s \in queue : /\ s \notin queue' /\ s \notin live
                                          /\ deliveryLog' = deliveryLog
    [] e = "stale"    -> \E w \in Procs : /\ status' = "accepted" /\ assignee' = Owner[w]
                                          /\ held'[w] \notin {0, epoch'}
    [] e = "release"  -> releases' # releases
    [] e = "respond"  -> responses' # responses
    [] OTHER          -> /\ epoch' = 2 /\ claimedBy'[1] # claimedBy'[2]
                         /\ Owner[claimedBy'[1]] = Owner[claimedBy'[2]]

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed = None THEN hit ELSE hit \cup {e \in Probes : Event(e)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, mentionVars, listVars, writeVars, streamVars, leaseVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ (MentionAct \/ ListAct \/ WriteAct \/ StreamAct \/ LeaseAct) /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

LinkTargetIsMentioned     == \A l \in links : l[2] \in stored
LinkMatchesCurrentHandle  == \A l \in links : l[1] # IdTok => snap[l[2]] = l[1]
LinkTokenPresent          == \A l \in links : IF l[1] = IdTok THEN l[2] \in ids ELSE l[1] \in toks
LinkComplete              == rendered => \A p \in stored :
                               /\ p \in ids => <<IdTok, p>> \in links
                               /\ snap[p] \in toks => <<snap[p], p>> \in links
StoredAreMembers          == stored \subseteq Members
HandlesUnique             == \A x, y \in Parts : x # y => handle[x] # handle[y]
ShownMatchesFilter        == shown \in {None, filter}
ShownIsLatestResponse     == shownId # 0 =>
                               /\ since <= shownId
                               /\ \/ shownId = latest
                                  \/ \E r \in inflight : r.id = latest
CursorBoundToFilter       == \A r \in inflight : r.cur \in {None, r.f}
CursorFromShownResponse   == cursor # None => cursor = shown /\ cursorFrom = shownId
AppliedMatchesLatest      == \A u \in applied : u[1] = u[2]
RetryPreservesInitialKey  == \A k1, k2 \in attempts : k1 = k2
AtMostOneEffect           == effects <= 1
AcceptedOnSeenVersion     == \A a \in accepted : a[1] = a[2]
DeliveredOnlyWhileScoped  == \A d \in deliveryLog : d[2] = TRUE
NoDeliveryAfterStop       == \A d \in deliveryLog : d[3] = TRUE
TerminalIsFinal           == stopped => conn = "terminal"
NoOpenStreamWithoutScope  == conn = "open" => "messages" \in live
TerminalOnSignal          == terminalSeen => stopped /\ conn = "terminal"
ResponseFromEpochClaimant == \A r \in responses : r[2] = r[3] /\ claimedBy[r[2]] = r[1]
ReleaseFromEpochClaimant  == \A r \in releases : r[2] = r[3] /\ claimedBy[r[2]] = r[1]
ActsWhileClaimed          == \A r \in responses \cup releases : r[4] = TRUE
SingleResponse            == \A r1, r2 \in responses : r1 = r2
HeldNeverAhead            == \A w \in Procs : held[w] <= epoch

Witness(w)      == armed # w \/ w \notin hit
WitnessLink     == Witness("link")
WitnessIdLink   == Witness("idlink")
WitnessPage     == Witness("page")
WitnessConflict == Witness("conflict")
WitnessReplay   == Witness("replay")
WitnessDrop     == Witness("drop")
WitnessStale    == Witness("stale")
WitnessReclaim  == Witness("reclaim")
WitnessRelease  == Witness("release")
WitnessRespond  == Witness("respond")
=============================================================================
