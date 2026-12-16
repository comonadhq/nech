---------------------------- MODULE B21GovernanceSurface ----------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxVer, MaxGen

None      == "none"
NoVer     == MaxVer + 1
Modes     == {"approval", "policy", "watch", "secrets", "list"}

Viewers   == {"h", "k"}
Approver  == "h"
Requester == "k"
AStates   == {"pending", "clarification_requested", "approved", "declined", "cancelled", "expired"}
Decidable == {"pending", "clarification_requested"}
Choices   == {"approve", "decline", "clarify"}
Keys      == {"k1", "k2", "k3"}
CliKey    == "c1"
Outs      == {"idle", "ok", "ambiguous", "stale"}
Vers      == 0..MaxVer
Final     == {"declined", "cancelled", "expired"}
Legal(c, s) == IF c = "clarify" THEN s = "pending" ELSE s \in Decidable
After(c)  == CASE c = "approve" -> "approved"
              [] c = "decline" -> "declined"
              [] OTHER         -> "clarification_requested"

Roles     == {"admin", "manager", "member"}
PScopes   == {"workspace", "channel", "participant", "request"}
Targets   == {"managed", "other"}
QWs       == {"none", "overnight", "day", "empty"}
Rules     == {"r0", "r1"}
NoDraft   == <<>>
SaveObs   == {"none", "current", "conflict", "silent"}
CanEdit(r, s, t) == r = "admin" \/ (r = "manager" /\ s \in {"channel", "request"} /\ t = "managed")

Tokens    == {"jwt", "pat"}
Tix       == 1..MaxGen
Sources   == {"stdin", "env", "argv"}
Leaks     == {"jwt", "resend", "telegram", "code"}
Fmts      == {"text", "json"}
Cmds      == {"request", "consume", "decide", "cancel", "linkCode", "setCredential"}
Payload(c) == CASE c = "linkCode" -> "code" [] c = "setCredential" -> "secret" [] OTHER -> "body"
Params    == {"ok", "slash", "empty", "dotdot"}
Enc(p)    == CASE p = "slash" -> "%2F" [] OTHER -> p

Filters   == {"f1", "f2"}
Items     == {"i1", "i2"}
Gens      == 1..MaxGen
Snap      == [g : Gens, f : Filters, s : SUBSET Items]

Probes    == {"decided", "replayed", "rotated", "staleShown", "cancelled", "olderDropped",
              "saved", "conflictKept", "reloaded", "quietRefused",
              "ticketMinted", "reconnectFresh", "argvRefused", "codePrinted", "pathRefused",
              "staleDropped", "released", "liveRemoved",
              "refreshKept", "conflictAfterRefresh", "lateDropped"}

VARIABLES mode,
          viewer, ast, aver, hist, seenVer, snaps, choice, key, keyOf, out, applied, decs,
          sends, cans, canTries, banner, regress, cliOut, vis, failq, view, lossSeen, goneSends,
          role, scope, tgt, pver, pseen, draft, qw, dirty, pbanner, saves, qwErr, cliTried,
          rules, authored, lastSave, rebase,
          tk, conn, minted, cur, used, openN, attempts, presented, leaked,
          tried, sentSec, refused, diag, printed, files, triedP, paths, received, fmt, pfmt,
          filter, latest, inflight, shown, shownF, shownG, srv, mine,
          armed, hit

apVars  == <<viewer, ast, aver, hist, seenVer, snaps, choice, key, keyOf, out, applied, decs,
             sends, cans, canTries, banner, regress, cliOut, vis, failq, view, lossSeen, goneSends>>
poVars  == <<role, scope, tgt, pver, pseen, draft, qw, dirty, pbanner, saves, qwErr, cliTried,
             rules, authored, lastSave, rebase>>
waVars  == <<tk, conn, minted, cur, used, openN, attempts, presented, leaked>>
seVars  == <<tried, sentSec, refused, diag, printed, files, triedP, paths, received, fmt, pfmt>>
liVars  == <<filter, latest, inflight, shown, shownF, shownG, srv, mine>>
vars    == <<mode, apVars, poVars, waVars, seVars, liVars, armed, hit>>

KeyFor(c) == IF \E k \in Keys : keyOf[k] = c
               THEN CHOOSE k \in Keys : keyOf[k] = c
               ELSE CHOOSE k \in Keys : keyOf[k] = None

TypeOK ==
  /\ mode \in Modes
  /\ viewer \in Viewers /\ ast \in AStates /\ aver \in Vers
  /\ hist \in [Vers -> AStates \cup {None}] /\ seenVer \in Vers /\ snaps \subseteq Vers
  /\ choice \in Choices \cup {None} /\ key \in Keys \cup {None}
  /\ keyOf \in [Keys -> Choices \cup {None}] /\ out \in Outs /\ applied \subseteq Keys \cup {CliKey}
  /\ decs \in Seq(Viewers \X (Keys \cup {CliKey}) \X Choices \X AStates) /\ Len(decs) <= MaxVer
  /\ sends \subseteq (Keys \X Choices \X BOOLEAN)
  /\ cans \subseteq (Viewers \X AStates \X BOOLEAN) /\ canTries \in 0..2
  /\ banner \in BOOLEAN /\ regress \in BOOLEAN /\ cliOut \in {"idle", "ok", "refused"}
  /\ vis \in BOOLEAN /\ failq \in BOOLEAN /\ view \in {"card", "gone"}
  /\ lossSeen \in BOOLEAN /\ goneSends \in BOOLEAN
  /\ role \in Roles /\ scope \in PScopes /\ tgt \in Targets
  /\ pver \in Vers /\ pseen \in Vers /\ draft \in Vers \cup {NoVer} /\ qw \in QWs
  /\ dirty \in BOOLEAN /\ pbanner \in Vers \cup {NoVer} /\ qwErr \in BOOLEAN /\ cliTried \in BOOLEAN
  /\ saves \subseteq (Vers \X Vers \X Roles \X PScopes \X Targets \X QWs)
  /\ rules \in Rules /\ authored \in {NoDraft} \cup (Vers \X Rules \X QWs) /\ lastSave \in SaveObs
  /\ rebase \in {<<>>} \cup (Vers \X Vers)
  /\ tk \in Tokens /\ conn \in {"closed", "open"} /\ minted \in 0..MaxGen /\ cur \in 0..MaxGen
  /\ used \subseteq Tix /\ openN \in [Tix -> 0..2]
  /\ attempts \subseteq (Tokens \X (0..MaxGen) \X BOOLEAN)
  /\ presented \subseteq 0..MaxGen /\ leaked \in BOOLEAN
  /\ tried \subseteq Sources /\ sentSec \subseteq Sources /\ refused \subseteq (Sources \cup Params)
  /\ diag \subseteq (Leaks \cup {"redacted"}) /\ printed \in 0..2
  /\ files \subseteq {"body", "code", "secret"} /\ triedP \subseteq Params
  /\ paths \subseteq (Params \cup {"%2F"})
  /\ received \in 0..2 /\ fmt \in Fmts /\ pfmt \in Fmts \cup {"none"}
  /\ filter \in Filters /\ latest \in Gens /\ inflight \subseteq Snap
  /\ shown \subseteq Items /\ shownF \in Filters \cup {None} /\ shownG \in 0..MaxGen
  /\ srv \subseteq Items /\ mine \subseteq Items
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ viewer \in IF mode = "approval" THEN Viewers ELSE {Approver}
  /\ ast = "pending" /\ aver = 0 /\ hist = [v \in Vers |-> IF v = 0 THEN "pending" ELSE None]
  /\ seenVer = 0 /\ snaps = {} /\ choice = None /\ key = None
  /\ keyOf = [k \in Keys |-> None] /\ out = "idle" /\ applied = {} /\ decs = <<>>
  /\ sends = {} /\ cans = {} /\ canTries = 0 /\ banner = FALSE /\ regress = FALSE
  /\ cliOut = "idle"
  /\ vis = TRUE /\ failq = FALSE /\ view = "card" /\ lossSeen = FALSE /\ goneSends = FALSE
  /\ role \in IF mode = "policy" THEN Roles ELSE {"admin"}
  /\ scope \in IF mode = "policy" THEN PScopes ELSE {"workspace"}
  /\ tgt \in IF mode = "policy" THEN Targets ELSE {"managed"}
  /\ pver = 0 /\ pseen = 0 /\ draft = NoVer /\ qw = "none" /\ dirty = FALSE
  /\ pbanner = NoVer /\ saves = {} /\ qwErr = FALSE /\ cliTried = FALSE
  /\ rules = "r0" /\ authored = NoDraft /\ lastSave = "none" /\ rebase = <<>>
  /\ tk \in IF mode = "watch" THEN Tokens ELSE {"pat"}
  /\ conn = "closed" /\ minted = 0 /\ cur = 0 /\ used = {}
  /\ openN = [t \in Tix |-> 0] /\ attempts = {} /\ presented = {} /\ leaked = FALSE
  /\ tried = {} /\ sentSec = {} /\ refused = {} /\ diag = {} /\ printed = 0
  /\ files = {} /\ triedP = {} /\ paths = {}
  /\ received = 0 /\ pfmt = "none"
  /\ fmt \in IF mode = "secrets" THEN Fmts ELSE {"text"}
  /\ filter = "f1" /\ latest = 1 /\ inflight = {[g |-> 1, f |-> "f1", s |-> {"i1"}]}
  /\ shown = {} /\ shownF = None /\ shownG = 0 /\ srv = {"i1"} /\ mine = {}
  /\ armed = None /\ hit = {}

Pick(c) ==
  /\ mode = "approval" /\ out \in {"idle", "ambiguous"} /\ c # choice
  /\ viewer = Approver /\ hist[seenVer] \in Decidable /\ view = "card"
  /\ c # "clarify" \/ hist[seenVer] = "pending"
  /\ choice' = c
  /\ key' = KeyFor(c)
  /\ keyOf' = [keyOf EXCEPT ![KeyFor(c)] = c]
  /\ UNCHANGED <<viewer, ast, aver, hist, seenVer, snaps, out, applied, decs, sends, cans,
                 canTries, banner, regress, cliOut>>
  /\ UNCHANGED <<vis, failq, view, lossSeen, goneSends>>

Submit ==
  /\ mode = "approval" /\ choice # None /\ out \in {"idle", "ambiguous"}
  /\ hist[seenVer] \in Decidable
  /\ view = "card"
  /\ goneSends' = (goneSends \/ view = "gone")
  /\ sends' = sends \cup {<<key, choice, hist[seenVer] \in Decidable>>}
  /\ \/ /\ key \in applied
        /\ out' = "ok"
        /\ UNCHANGED <<ast, aver, hist, decs, applied, banner, snaps>>
     \/ /\ key \notin applied /\ ast \in Decidable /\ viewer = Approver /\ aver < MaxVer
        /\ choice # "clarify" \/ ast = "pending"
        /\ vis
        /\ ast' = After(choice) /\ aver' = aver + 1
        /\ hist' = [hist EXCEPT ![aver + 1] = After(choice)]
        /\ decs' = Append(decs, <<viewer, key, choice, ast>>)
        /\ applied' = applied \cup {key}
        /\ snaps' = snaps \cup {aver + 1}
        /\ out' \in {"ok", "ambiguous"}
        /\ UNCHANGED banner
     \/ /\ key \notin applied /\ ~Legal(choice, ast)
        /\ vis
        /\ out' = "stale" /\ banner' = TRUE
        /\ snaps' = snaps \cup {aver}
        /\ UNCHANGED <<ast, aver, hist, decs, applied>>
     \/ /\ out' = "ambiguous"
        /\ UNCHANGED <<ast, aver, hist, decs, applied, banner, snaps>>
  /\ UNCHANGED <<viewer, seenVer, choice, key, keyOf, cans, canTries, regress, cliOut>>
  /\ UNCHANGED <<vis, failq, view, lossSeen>>

CliDecide(c) ==
  /\ mode = "approval" /\ cliOut = "idle" /\ aver < MaxVer
  /\ LET ok == viewer = Approver /\ Legal(c, ast)
     IN /\ cliOut' = IF ok THEN "ok" ELSE "refused"
        /\ IF ok
             THEN /\ ast' = After(c) /\ aver' = aver + 1
                  /\ hist' = [hist EXCEPT ![aver + 1] = After(c)]
                  /\ decs' = Append(decs, <<viewer, CliKey, c, ast>>)
                  /\ applied' = applied \cup {CliKey}
                  /\ snaps' = snaps \cup {aver + 1}
             ELSE UNCHANGED <<ast, aver, hist, decs, applied, snaps>>
  /\ UNCHANGED <<viewer, seenVer, choice, key, keyOf, out, sends, cans, canTries, banner, regress>>
  /\ UNCHANGED <<vis, failq, view, lossSeen, goneSends>>

Sweep ==
  /\ mode = "approval" /\ ast \in Decidable \cup {"approved"} /\ aver < MaxVer
  /\ ast' = "expired" /\ aver' = aver + 1
  /\ hist' = [hist EXCEPT ![aver + 1] = "expired"]
  /\ snaps' = snaps \cup {aver + 1}
  /\ UNCHANGED <<viewer, seenVer, choice, key, keyOf, out, applied, decs, sends, cans, canTries,
                 banner, regress, cliOut>>
  /\ UNCHANGED <<vis, failq, view, lossSeen, goneSends>>

Cancel ==
  /\ mode = "approval" /\ viewer = Requester /\ hist[seenVer] \in Decidable
  /\ canTries = 0
  /\ canTries' = canTries + 1
  /\ IF ast \in Decidable /\ aver < MaxVer
       THEN /\ ast' = "cancelled" /\ aver' = aver + 1
            /\ hist' = [hist EXCEPT ![aver + 1] = "cancelled"]
            /\ snaps' = snaps \cup {aver + 1}
            /\ cans' = cans \cup {<<viewer, ast, TRUE>>}
            /\ UNCHANGED <<out, banner>>
       ELSE /\ out' = "stale" /\ banner' = TRUE
            /\ snaps' = snaps \cup {aver}
            /\ cans' = cans \cup {<<viewer, ast, FALSE>>}
            /\ UNCHANGED <<ast, aver, hist>>
  /\ UNCHANGED <<viewer, seenVer, choice, key, keyOf, applied, decs, sends, regress, cliOut>>
  /\ UNCHANGED <<vis, failq, view, lossSeen, goneSends>>

Refetch ==
  /\ mode = "approval" /\ snaps = {}
  /\ snaps' = snaps \cup {aver}
  /\ UNCHANGED <<viewer, ast, aver, hist, seenVer, choice, key, keyOf, out, applied, decs,
                 sends, cans, canTries, banner, regress, cliOut>>
  /\ UNCHANGED <<vis, failq, view, lossSeen, goneSends>>

Arrive(v) ==
  /\ mode = "approval" /\ v \in snaps
  /\ snaps' = snaps \ {v}
  /\ seenVer' = IF v > seenVer THEN v ELSE seenVer
  /\ regress' = (regress \/ seenVer' < seenVer)
  /\ view' = view
  /\ UNCHANGED <<viewer, ast, aver, hist, choice, key, keyOf, out, applied, decs, sends, cans,
                 canTries, banner, cliOut>>
  /\ UNCHANGED <<vis, failq, lossSeen, goneSends>>

Lose ==
  /\ mode = "approval" /\ vis
  /\ vis' = FALSE /\ failq' = TRUE
  /\ UNCHANGED <<viewer, ast, aver, hist, seenVer, snaps, choice, key, keyOf, out, applied, decs,
                 sends, cans, canTries, banner, regress, cliOut, view, lossSeen, goneSends>>

FailArrive ==
  /\ mode = "approval" /\ failq
  /\ failq' = FALSE /\ lossSeen' = TRUE
  /\ view' = "gone"
  /\ UNCHANGED <<viewer, ast, aver, hist, seenVer, snaps, choice, key, keyOf, out, applied, decs,
                 sends, cans, canTries, banner, regress, cliOut, vis, goneSends>>

ApAct ==
  /\ \/ \E c \in Choices : Pick(c) \/ (vis /\ CliDecide(c))
     \/ Submit
     \/ vis /\ Sweep
     \/ vis /\ Cancel
     \/ vis /\ Refetch
     \/ \E v \in snaps : Arrive(v)
     \/ Lose
     \/ FailArrive
  /\ UNCHANGED <<mode, poVars, waVars, seVars, liVars>>

Author(q) ==
  /\ mode = "policy" /\ CanEdit(role, scope, tgt) /\ draft = NoVer
  /\ draft' = pseen /\ qw' = q /\ dirty' = TRUE
  /\ rules' = "r0" /\ authored' = <<pseen, "r0", q>>
  /\ UNCHANGED <<role, scope, tgt, pver, pseen, pbanner, saves, qwErr, cliTried, lastSave>>

Edit(q) ==
  /\ mode = "policy" /\ draft # NoVer /\ q # qw
  /\ qw' = q /\ qwErr' = FALSE
  /\ authored' = <<authored[1], authored[2], q>>
  /\ UNCHANGED <<role, scope, tgt, pver, pseen, draft, dirty, pbanner, saves, cliTried>>
  /\ UNCHANGED <<rules, lastSave>>

EditRules(r) ==
  /\ mode = "policy" /\ draft # NoVer /\ r # rules
  /\ rules' = r /\ authored' = <<authored[1], r, authored[3]>>
  /\ UNCHANGED <<role, scope, tgt, pver, pseen, draft, qw, dirty, pbanner, saves, qwErr, cliTried>>
  /\ UNCHANGED lastSave

Save ==
  /\ mode = "policy" /\ draft # NoVer /\ pbanner = NoVer
  /\ IF qw = "empty"
       THEN /\ qwErr' = TRUE
            /\ UNCHANGED <<pver, pseen, draft, dirty, pbanner, saves>>
       ELSE IF ~CanEdit(role, scope, tgt)
         THEN UNCHANGED <<pver, pseen, draft, dirty, pbanner, saves, qwErr>>
         ELSE IF draft = pver
           THEN /\ pver < MaxVer
                /\ pver' = pver + 1 /\ pseen' = pver + 1
                /\ saves' = saves \cup {<<draft, pver, role, scope, tgt, qw>>}
                /\ draft' = NoVer /\ dirty' = FALSE
                /\ UNCHANGED <<pbanner, qwErr>>
           ELSE /\ pbanner' = pver
                /\ UNCHANGED <<pver, pseen, draft, dirty, saves, qwErr>>
  /\ UNCHANGED <<role, scope, tgt, qw, cliTried>>
  /\ lastSave' = CASE qw = "empty"    -> lastSave
                    [] draft = pver     -> "current"
                    [] pbanner' = pver  -> "conflict"
                    [] OTHER            -> "silent"
  /\ authored' = IF saves' # saves THEN NoDraft ELSE authored
  /\ rebase' = IF saves' # saves THEN <<>> ELSE rebase
  /\ UNCHANGED rules

CliSet ==
  /\ mode = "policy" /\ ~cliTried /\ pver < MaxVer
  /\ cliTried' = TRUE
  /\ IF CanEdit(role, scope, tgt) /\ pseen = pver
       THEN /\ pver' = pver + 1
            /\ saves' = saves \cup {<<pseen, pver, role, scope, tgt, "day">>}
       ELSE UNCHANGED <<pver, saves>>
  /\ UNCHANGED <<role, scope, tgt, pseen, draft, qw, dirty, pbanner, qwErr>>
  /\ UNCHANGED <<rules, authored, lastSave>>

OtherWrite ==
  /\ mode = "policy" /\ pver < MaxVer
  /\ pver' = pver + 1
  /\ UNCHANGED <<role, scope, tgt, pseen, draft, qw, dirty, pbanner, saves, qwErr, cliTried>>
  /\ UNCHANGED <<rules, authored, lastSave>>

Refresh ==
  /\ mode = "policy" /\ pseen # pver
  /\ pseen' = pver
  /\ UNCHANGED <<role, scope, tgt, pver, draft, qw, dirty, pbanner, saves, qwErr, cliTried>>
  /\ UNCHANGED <<rules, authored, lastSave>>

Reload ==
  /\ mode = "policy" /\ pbanner # NoVer
  /\ LET base == pbanner
     IN /\ draft' = base /\ authored' = <<base, authored[2], authored[3]>>
        /\ rebase' = <<base, pbanner>>
  /\ pseen' = pver /\ pbanner' = NoVer
  /\ UNCHANGED <<role, scope, tgt, pver, qw, dirty, saves, qwErr, cliTried>>
  /\ UNCHANGED <<rules, lastSave>>

Discard ==
  /\ mode = "policy" /\ draft # NoVer
  /\ draft' = NoVer /\ dirty' = FALSE /\ pbanner' = NoVer /\ qwErr' = FALSE /\ qw' = "none"
  /\ UNCHANGED <<role, scope, tgt, pver, pseen, saves, cliTried>>
  /\ rules' = "r0" /\ authored' = NoDraft /\ rebase' = <<>>
  /\ UNCHANGED lastSave

PoAct ==
  /\ \/ /\ \/ \E q \in QWs : Author(q) \/ Edit(q)
           \/ \E r \in Rules : EditRules(r)
           \/ CliSet \/ OtherWrite \/ Refresh
        /\ UNCHANGED rebase
     \/ Save \/ Reload \/ Discard
  /\ UNCHANGED <<mode, apVars, waVars, seVars, liVars>>

Mint ==
  /\ mode = "watch" /\ tk = "jwt" /\ conn = "closed" /\ cur = 0 /\ minted < MaxGen
  /\ minted' = minted + 1 /\ cur' = minted + 1
  /\ UNCHANGED <<tk, conn, used, openN, attempts, presented, leaked>>

Open ==
  /\ mode = "watch" /\ conn = "closed" /\ (tk = "pat" \/ cur # 0)
  /\ attempts' = attempts \cup {<<tk, cur, tk = "pat" \/ cur \notin presented>>}
  /\ presented' = presented \cup {cur}
  /\ IF tk = "jwt" /\ (cur = 0 \/ cur \in used)
       THEN UNCHANGED <<conn, used, openN>>
       ELSE /\ conn' = "open"
            /\ used' = IF tk = "jwt" THEN used \cup {cur} ELSE used
            /\ openN' = IF tk = "jwt" THEN [openN EXCEPT ![cur] = @ + 1] ELSE openN
  /\ cur' = 0
  /\ UNCHANGED <<tk, minted, leaked>>

Leak(t) ==
  /\ mode = "watch" /\ ~leaked /\ t \in 1..minted
  /\ leaked' = TRUE
  /\ IF t \in used
       THEN UNCHANGED <<used, openN>>
       ELSE /\ used' = used \cup {t} /\ openN' = [openN EXCEPT ![t] = @ + 1]
  /\ UNCHANGED <<tk, conn, minted, cur, attempts, presented>>

Drop ==
  /\ mode = "watch" /\ conn = "open"
  /\ conn' = "closed"
  /\ UNCHANGED <<tk, minted, cur, used, openN, attempts, presented, leaked>>

WaAct ==
  /\ \/ Mint \/ Open \/ Drop
     \/ \E t \in Tix : Leak(t)
  /\ UNCHANGED <<mode, apVars, poVars, seVars, liVars>>

SetCredential(src) ==
  /\ mode = "secrets" /\ src \notin tried
  /\ tried' = tried \cup {src}
  /\ IF src = "argv"
       THEN /\ refused' = refused \cup {src} /\ UNCHANGED sentSec
       ELSE /\ sentSec' = sentSec \cup {src} /\ UNCHANGED refused
  /\ UNCHANGED <<diag, printed, files, triedP, paths>>
  /\ UNCHANGED <<received, fmt, pfmt>>

Fail(x) ==
  /\ mode = "secrets" /\ diag = {}
  /\ diag' = diag \cup {"redacted"}
  /\ UNCHANGED <<tried, sentSec, refused, printed, files, triedP, paths>>
  /\ UNCHANGED <<received, fmt, pfmt>>

LinkCode ==
  /\ mode = "secrets" /\ received = 0
  /\ received' = received + 1
  /\ printed' = printed + 1
  /\ pfmt' = fmt
  /\ UNCHANGED <<tried, sentSec, refused, diag, files, triedP, paths, fmt>>

Persist(c) ==
  /\ mode = "secrets"
  /\ files' = IF c \in {"request", "consume", "decide"} THEN files \cup {Payload(c)} ELSE files
  /\ files' # files
  /\ UNCHANGED <<tried, sentSec, refused, diag, printed, triedP, paths>>
  /\ UNCHANGED <<received, fmt, pfmt>>

Path(p) ==
  /\ mode = "secrets" /\ p \notin triedP
  /\ triedP' = triedP \cup {p}
  /\ IF p \in {"empty", "dotdot"}
       THEN /\ refused' = refused \cup {p} /\ UNCHANGED paths
       ELSE /\ paths' = paths \cup {Enc(p)} /\ UNCHANGED refused
  /\ UNCHANGED <<tried, sentSec, diag, printed, files>>
  /\ UNCHANGED <<received, fmt, pfmt>>

SeAct ==
  /\ \/ \E s \in Sources : SetCredential(s)
     \/ \E x \in Leaks : Fail(x)
     \/ LinkCode
     \/ \E c \in Cmds : Persist(c)
     \/ \E p \in Params : Path(p)
  /\ UNCHANGED <<mode, apVars, poVars, waVars, liVars>>

ChangeFilter(f) ==
  /\ mode = "list" /\ f # filter /\ latest < MaxGen
  /\ filter' = f /\ latest' = latest + 1
  /\ inflight' = inflight \cup {[g |-> latest + 1, f |-> f, s |-> srv]}
  /\ shownF' = None /\ shown' = {} /\ shownG' = 0
  /\ UNCHANGED <<srv, mine>>

ListRefetch ==
  /\ mode = "list" /\ latest < MaxGen
  /\ latest' = latest + 1
  /\ inflight' = inflight \cup {[g |-> latest + 1, f |-> filter, s |-> srv]}
  /\ UNCHANGED <<filter, shown, shownF, shownG, srv, mine>>

ListArrive(r) ==
  /\ mode = "list" /\ r \in inflight
  /\ inflight' = inflight \ {r}
  /\ IF r.g = latest
       THEN shown' = r.s /\ shownF' = r.f /\ shownG' = r.g
       ELSE UNCHANGED <<shown, shownF, shownG>>
  /\ UNCHANGED <<filter, latest, srv, mine>>

Release(i) ==
  /\ mode = "list" /\ i \in shown /\ i \in srv /\ latest < MaxGen
  /\ srv' = srv \ {i} /\ mine' = mine \cup {i} /\ shown' = shown \ {i}
  /\ latest' = latest + 1
  /\ inflight' = inflight \cup {[g |-> latest + 1, f |-> filter, s |-> srv']}
  /\ UNCHANGED <<filter, shownF, shownG>>

OtherRelease(i) ==
  /\ mode = "list" /\ i \in srv
  /\ srv' = srv \ {i}
  /\ UNCHANGED <<filter, latest, inflight, shown, shownF, shownG, mine>>

NewHeld(i) ==
  /\ mode = "list" /\ i \notin srv /\ i \notin mine
  /\ srv' = srv \cup {i}
  /\ UNCHANGED <<filter, latest, inflight, shown, shownF, shownG, mine>>

LoadMore(s) ==
  /\ mode = "list" /\ shownG # 0 /\ shownG = latest
  /\ s \subseteq srv
  /\ shown' = shown \cup (s \ mine)
  /\ inflight' = inflight
  /\ UNCHANGED <<filter, latest, shownF, shownG, srv, mine>>

LiAct ==
  /\ \/ \E f \in Filters : ChangeFilter(f)
     \/ ListRefetch
     \/ \E r \in inflight : ListArrive(r)
     \/ \E i \in Items : Release(i) \/ OtherRelease(i) \/ NewHeld(i)
     \/ \E s \in SUBSET Items : LoadMore(s)
  /\ UNCHANGED <<mode, apVars, poVars, waVars, seVars>>

Event(e) ==
  CASE e = "decided"        -> Len(decs') > Len(decs) /\ cliOut' = cliOut
    [] e = "replayed"       -> out = "ambiguous" /\ key \in applied /\ out' = "ok" /\ decs' = decs
    [] e = "rotated"        -> out = "ambiguous" /\ key # None /\ key' # key
    [] e = "staleShown"     -> out # "stale" /\ out' = "stale" /\ banner'
    [] e = "cancelled"      -> \E c \in cans' \ cans : c[1] = viewer /\ c[3]
    [] e = "olderDropped"   -> \E v \in snaps : v \notin snaps' /\ v < seenVer /\ seenVer' = seenVer
    [] e = "saved"          -> saves' # saves /\ cliTried' = cliTried
    [] e = "conflictKept"   -> pbanner = NoVer /\ pbanner' # NoVer /\ draft' # NoVer
    [] e = "reloaded"       -> rebase # <<>> /\ draft = rebase[2] /\ rebase[2] < pver
                               /\ pbanner = NoVer /\ pbanner' = pver /\ saves' = saves
    [] e = "quietRefused"   -> ~qwErr /\ qwErr' /\ saves' = saves
    [] e = "ticketMinted"   -> minted' > minted
    [] e = "reconnectFresh" -> tk = "jwt" /\ conn = "closed" /\ conn' = "open" /\ \E t \in presented : t # cur
    [] e = "argvRefused"    -> "argv" \in refused' \ refused
    [] e = "codePrinted"    -> printed' = 1 /\ printed = 0
    [] e = "pathRefused"    -> "dotdot" \in refused' \ refused
    [] e = "staleDropped"   -> \E r \in inflight : r \notin inflight' /\ r.g # latest /\ shown' = shown
    [] e = "released"       -> mine' # mine
    [] e = "refreshKept"    -> dirty /\ rules = "r1" /\ qw = "overnight" /\ pseen' # pseen /\ draft' = draft
    [] e = "conflictAfterRefresh" -> pbanner = NoVer /\ pbanner' # NoVer /\ pseen = pver
    [] e = "lateDropped"    -> view = "gone" /\ \E v \in snaps : v \notin snaps' /\ v > seenVer
    [] OTHER                -> \E i \in shown : i \notin shown' /\ i \notin mine' /\ i \notin srv

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed = None THEN hit ELSE hit \cup {e \in Probes : Event(e)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, apVars, poVars, waVars, seVars, liVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ (ApAct \/ PoAct \/ WaAct \/ SeAct \/ LiAct) /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

DecideOnlyApprover     == \A i \in 1..Len(decs) : decs[i][1] = Approver
DecideOnlyDecidable    == \A i \in 1..Len(decs) : decs[i][4] \in Decidable
OneEffectPerKey        == \A i, j \in 1..Len(decs) : i < j => decs[i][2] # decs[j][2]
KeyPerPayload          == \A s1, s2 \in sends : (s1[1] = s2[1]) = (s1[2] = s2[2])
OkMeansApplied         == out = "ok" => key \in applied
RetryNeverStale        == out = "stale" => key \notin applied
SendsFromShownControls == \A s \in sends : s[3]
StaleShowsBanner       == out = "stale" => banner
SeenNeverAhead         == seenVer <= aver
SeenMonotone           == ~regress
ApprovalTerminalFinal  == \A v, w \in Vers : v <= w /\ w <= aver /\ hist[v] \in Final => hist[w] = hist[v]
CancelOnlyRequester    == \A c \in cans : c[1] = Requester
CancelOnlyOpen         == \A c \in cans : c[3] => c[2] \in Decidable
CancelNoRetry          == canTries <= 1
SaveOnlyByEditor       == \A s \in saves : CanEdit(s[3], s[4], s[5])
DraftOnlyForEditor     == draft # NoVer => CanEdit(role, scope, tgt)
SaveOnServerVersion    == \A s \in saves : s[1] = s[2]
NoEmptyQuietWindow     == \A s \in saves : s[6] # "empty"
ConflictKeepsDraft     == pbanner # NoVer => draft # NoVer /\ dirty
DirtyKeepsDraft        == dirty => draft # NoVer
PolicySeenNotAhead     == pseen <= pver /\ (draft # NoVer => draft <= pver)
BannerShowsNewer       == pbanner # NoVer => pbanner <= pver /\ draft < pbanner
JwtStreamUsesTicket    == \A a \in attempts : a[1] = "jwt" => a[2] # 0
ReconnectMintsFresh    == \A a \in attempts : a[3]
TicketSingleUse        == \A t \in Tix : openN[t] <= 1
PatNeedsNoTicket       == \A a \in attempts : a[1] = "pat" => a[2] = 0
NoArgvSecret           == "argv" \notin sentSec
NoSecretAtRest         == files \cap {"code", "secret"} = {}
DiagRedacted           == diag \subseteq {"redacted"}
CodePrintedOnce        == printed <= 1
SentPathsSafe          == paths \subseteq {"ok", "%2F"}
ShownFromLatest        == shownG # 0 => shownG = latest \/ \E r \in inflight : r.g = latest
ShownMatchesFilter     == shownF \in {None, filter}
ReleasedStayHidden     == mine \cap shown = {}
DraftIntact            == (authored = NoDraft) = ~dirty /\ (authored # NoDraft => <<draft, rules, qw>> = authored)
StaleSaveConflicts     == lastSave # "silent"
CodeOutputPerReceipt   == printed = received /\ (received > 0 => pfmt = fmt)
LossHidesCard          == lossSeen => view = "gone"
NoDecisionWhenGone     == ~goneSends
ReloadOnBanner         == rebase # <<>> => rebase[1] = rebase[2]

Witness(w)             == armed # w \/ w \notin hit
WitnessDecided         == Witness("decided")
WitnessReplayed        == Witness("replayed")
WitnessRotated         == Witness("rotated")
WitnessStaleShown      == Witness("staleShown")
WitnessCancelled       == Witness("cancelled")
WitnessOlderDropped    == Witness("olderDropped")
WitnessSaved           == Witness("saved")
WitnessConflictKept    == Witness("conflictKept")
WitnessReloaded        == Witness("reloaded")
WitnessQuietRefused    == Witness("quietRefused")
WitnessTicketMinted    == Witness("ticketMinted")
WitnessReconnectFresh  == Witness("reconnectFresh")
WitnessArgvRefused     == Witness("argvRefused")
WitnessCodePrinted     == Witness("codePrinted")
WitnessPathRefused     == Witness("pathRefused")
WitnessStaleDropped    == Witness("staleDropped")
WitnessReleased        == Witness("released")
WitnessLiveRemoved     == Witness("liveRemoved")
WitnessRefreshKept     == Witness("refreshKept")
WitnessConflictAfterRefresh == Witness("conflictAfterRefresh")
WitnessLateDropped     == Witness("lateDropped")
=============================================================================
