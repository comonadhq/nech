------------------------ MODULE B19GovernanceApprovals ------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxMsg, BurstCap, MaxSeq, MaxTok

None      == "none"
NoT       == <<>>
Modes     == {"budget", "held", "approval"}

Agents    == {"x", "y"}
Authors   == Agents \cup {"h"}
Layers    == {"ws", "ch", "pt", "rq"}
Editable  == {"ws", "pt"}
Caps      == 1..2

WakeModes == {"manual", "mentions", "all"}
Outcomes  == {"none", "hold", "wake"}
RelVias   == {"auto", "admin"}
Seqs      == 1..MaxSeq

AStates   == {"none", "pending", "clarify", "approved", "declined", "expired", "consumed", "cancelled"}
Open      == {"pending", "clarify"}
Live      == {"pending", "clarify", "approved"}
Terminal  == {"declined", "expired", "consumed", "cancelled"}
Actors    == {"rh", "oh", "ag"}
DKinds    == {"approve", "decline", "clarify"}
Consumers == {"k1", "k2"}

Probes    == {"hopRefused", "budgetRefused", "burstRefused", "tightened", "concurrent",
              "coalesced", "released", "adminReleased", "revokedHeld", "skipped",
              "consumed", "staleRevoked", "staleTightened", "staleTerminal", "lazyExpired",
              "swept", "clarified", "foreignRefused", "transitionRefused", "manualHeld", "replayRefused", "mentionsHeld"}

VARIABLES mode,
          msgs, pol, wfc, burst, wfrom, ph, lastSend,
          wmode, paused, tok, revoked, seq, gen, held, pend, elig, targ, wakes, rel, revLen, lastIn, lastRel,
          ast, late, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec,
          armed, hit

budgetVars == <<msgs, pol, wfc, burst, wfrom, ph, lastSend>>
heldVars   == <<wmode, paused, tok, revoked, seq, gen, held, pend, elig, targ, wakes, rel, revLen, lastIn, lastRel>>
apprVars   == <<ast, late, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>
vars       == <<mode, budgetVars, heldVars, apprVars, armed, hit>>

Min(S)   == CHOOSE m \in S : \A n \in S : m <= n
Max(S)   == CHOOSE m \in S : \A n \in S : m >= n
AgentCount(ms, c) == Cardinality({i \in 1..Len(ms) : ms[i][1] \in Agents /\ ms[i][4] = c})
RootsSince(ms, from, a) == Cardinality({i \in (from + 1)..Len(ms) : ms[i][1] = a /\ ms[i][2] = 0})
Bound(ws, g) == held # {} /\ pend # {} /\ ws[Len(ws)] = Max(pend) /\ g = (CHOOSE h \in held : TRUE)[3]

TypeOK ==
  /\ mode \in Modes
  /\ \A i \in 1..Len(msgs) : msgs[i] \in Authors \X (0..MaxMsg) \X (0..MaxMsg) \X (1..MaxMsg) \X BOOLEAN
  /\ Len(msgs) <= MaxMsg
  /\ pol \in [Layers -> [h : Caps, w : Caps]]
  /\ wfc \in [1..MaxMsg -> 0..MaxMsg]
  /\ burst \in [Agents -> 0..(BurstCap + 1)]
  /\ wfrom \in 0..MaxMsg
  /\ ph \in [Agents -> {NoT} \cup ((0..MaxMsg) \X (0..MaxMsg))]
  /\ lastSend \in {NoT} \cup (BOOLEAN \X (0..MaxMsg) \X Caps \X (0..MaxMsg) \X Caps \X (0..(BurstCap + 1))
                             \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ wmode \in WakeModes /\ paused \in BOOLEAN /\ tok \in 0..MaxTok /\ revoked \in BOOLEAN
  /\ seq \in 0..MaxSeq /\ gen \in 0..MaxSeq /\ held \subseteq Seqs \X Seqs \X Seqs
  /\ pend \subseteq Seqs /\ elig \subseteq Seqs /\ targ \subseteq Seqs
  /\ \A i \in 1..Len(wakes) : wakes[i] \in Seqs
  /\ rel \in {NoT} \cup (Seqs \X Seqs \X Seqs) /\ revLen \in 0..MaxSeq
  /\ lastIn \in {NoT} \cup (BOOLEAN \X BOOLEAN \X WakeModes \X Outcomes \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ lastRel \in {NoT} \cup (RelVias \X Nat \X BOOLEAN \X WakeModes \X BOOLEAN \X BOOLEAN)
  /\ ast \in AStates /\ late \in BOOLEAN /\ artOk \in BOOLEAN /\ reqOpen \in BOOLEAN
  /\ blocked \in BOOLEAN /\ lock \subseteq Consumers
  /\ cph \in [Consumers -> {NoT} \cup (BOOLEAN \X BOOLEAN)]
  /\ ncons \in 0..2
  /\ \A i \in 1..Len(decs) : decs[i] \in Actors \X DKinds
  /\ decGhost \subseteq Actors \X DKinds \X Nat
  /\ term \in Terminal \cup {None}
  /\ lastCons \in {NoT} \cup (BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ lastDec \in {NoT} \cup (Actors \X DKinds \X AStates \X BOOLEAN \X BOOLEAN)
  /\ reqRec \in {NoT} \cup (BOOLEAN \X BOOLEAN)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ msgs = IF mode = "budget" THEN << <<"h", 0, 0, 1, TRUE>> >> ELSE <<>>
  /\ pol = [l \in Layers |-> [h |-> 2, w |-> 2]]
  /\ wfc = [c \in 1..MaxMsg |-> 0]
  /\ burst = [a \in Agents |-> 0]
  /\ wfrom = 0
  /\ ph = [a \in Agents |-> NoT]
  /\ lastSend = NoT
  /\ wmode = "mentions" /\ paused = FALSE /\ tok = MaxTok /\ revoked = FALSE
  /\ seq = 0 /\ gen = 0 /\ held = {} /\ pend = {} /\ elig = {} /\ targ = {} /\ wakes = <<>>
  /\ rel = NoT /\ revLen = 0 /\ lastIn = NoT /\ lastRel = NoT
  /\ ast = "none" /\ late = FALSE /\ artOk = TRUE /\ reqOpen = TRUE /\ blocked = FALSE
  /\ lock = {} /\ cph = [k \in Consumers |-> NoT] /\ ncons = 0
  /\ decs = <<>> /\ decGhost = {} /\ term = None
  /\ lastCons = NoT /\ lastDec = NoT /\ reqRec = NoT
  /\ armed = None /\ hit = {}

SetPolicy(l, h, w) ==
  /\ pol' = [pol EXCEPT ![l] = [h |-> h, w |-> w]]
  /\ UNCHANGED <<msgs, wfc, burst, wfrom, ph, lastSend>>

HumanPost(p) ==
  /\ Len(msgs) < MaxMsg /\ p \in 0..Len(msgs)
  /\ msgs' = Append(msgs, <<"h", p, 0, Len(msgs) + 1, TRUE>>)
  /\ UNCHANGED <<pol, wfc, burst, wfrom, ph, lastSend>>

Begin(a, p) ==
  /\ ph[a] = NoT /\ Len(msgs) < MaxMsg /\ p \in 0..Len(msgs)
  /\ ph' = [ph EXCEPT ![a] = <<p, IF p = 0 THEN 0 ELSE wfc[msgs[p][4]]>>]
  /\ UNCHANGED <<msgs, pol, wfc, burst, wfrom, lastSend>>

Commit(a) ==
  /\ ph[a] # NoT /\ Len(msgs) < MaxMsg
  /\ LET p    == ph[a][1]
         hop  == IF p = 0 THEN 1 ELSE msgs[p][3] + 1
         corr == IF p = 0 THEN Len(msgs) + 1 ELSE msgs[p][4]
         effH == Min({pol[l].h : l \in Layers})
         effW == Min({pol[l].w : l \in Layers})
         cnt  == IF p = 0 THEN 0 ELSE wfc[corr]
         okH  == hop <= effH
         okW  == cnt + 1 <= effW
         okB  == p # 0 \/ burst[a] < BurstCap
         ok   == okH /\ okW /\ okB
     IN /\ msgs' = IF ok THEN Append(msgs, <<a, p, hop, corr, TRUE>>) ELSE msgs
        /\ wfc' = IF ok THEN [wfc EXCEPT ![corr] = @ + 1] ELSE wfc
        /\ burst' = IF ok /\ p = 0 THEN [burst EXCEPT ![a] = @ + 1] ELSE burst
        /\ lastSend' = <<ok, hop, effH, AgentCount(msgs', corr), effW, burst'[a],
                         \A l \in Layers : effH <= pol[l].h /\ effW <= pol[l].w,
                         (\E l \in Layers : effH = pol[l].h) /\ (\E l \in Layers : effW = pol[l].w),
                         ok \/ msgs' = msgs, p = 0, TRUE>>
  /\ ph' = [ph EXCEPT ![a] = NoT]
  /\ UNCHANGED <<pol, wfrom>>

Transit(a, p) ==
  /\ Len(msgs) < MaxMsg /\ p \in 1..Len(msgs)
  /\ LET hop  == msgs[p][3]
         corr == msgs[p][4]
         effW == Min({pol[l].w : l \in Layers})
         ok   == wfc[corr] + 1 <= effW
     IN /\ msgs' = IF ok THEN Append(msgs, <<a, p, hop, corr, FALSE>>) ELSE msgs
        /\ wfc' = IF ok THEN [wfc EXCEPT ![corr] = @ + 1] ELSE wfc
        /\ lastSend' = <<ok, hop, Min({pol[l].h : l \in Layers}), AgentCount(msgs', corr), effW, burst[a],
                         \A l \in Layers : effW <= pol[l].w, \E l \in Layers : effW = pol[l].w,
                         ok \/ msgs' = msgs, FALSE, FALSE>>
  /\ UNCHANGED <<pol, burst, wfrom, ph>>

Window ==
  /\ \E a \in Agents : burst[a] > 0
  /\ burst' = [a \in Agents |-> 0]
  /\ wfrom' = Len(msgs)
  /\ UNCHANGED <<msgs, pol, wfc, ph, lastSend>>

BudgetAct ==
  \/ \E l \in Editable, h \in Caps, w \in Caps : SetPolicy(l, h, w)
  \/ \E p \in 0..MaxMsg : HumanPost(p)
  \/ \E a \in Agents, p \in 0..MaxMsg : Begin(a, p)
  \/ \E a \in Agents : Commit(a)
  \/ \E p \in 1..MaxMsg : Transit("x", p)
  \/ Window

Post(t, s) ==
  /\ seq < MaxSeq
  /\ LET eligible == ~s /\ (wmode = "all" \/ (wmode = "mentions" /\ t))
         gate     == paused \/ tok = 0
         outcome  == IF ~eligible \/ revoked THEN "none"
                     ELSE IF gate \/ held # {} THEN "hold" ELSE "wake"
         due      == ~s /\ ~revoked /\ wmode # "manual" /\ (t \/ wmode = "all")
         n        == seq + 1
     IN /\ seq' = n
        /\ wakes' = IF outcome = "wake" THEN Append(wakes, n) ELSE wakes
        /\ tok' = IF outcome = "wake" THEN tok - 1 ELSE tok
        /\ gen' = IF outcome = "hold" /\ held = {} THEN gen + 1 ELSE gen
        /\ held' = IF outcome # "hold" THEN held
                   ELSE IF held = {} THEN {<<n, 1, gen + 1>>}
                   ELSE {<<n, h[2] + 1, h[3]>> : h \in held}
        /\ pend' = IF outcome = "hold" THEN pend \cup {n} ELSE pend
        /\ elig' = IF due THEN elig \cup {n} ELSE elig
        /\ targ' = IF outcome = "hold" /\ t THEN targ \cup {n} ELSE targ
        /\ lastIn' = <<t, s, wmode, outcome, paused \/ tok = 0, held # {}, due, n \in pend'>>
  /\ UNCHANGED <<wmode, paused, revoked, rel, revLen, lastRel>>

Refill ==
  /\ tok < MaxTok
  /\ tok' = tok + 1
  /\ UNCHANGED <<wmode, paused, revoked, seq, gen, held, pend, elig, targ, wakes, rel, revLen, lastIn, lastRel>>

Toggle ==
  /\ paused' = ~paused
  /\ UNCHANGED <<wmode, tok, revoked, seq, gen, held, pend, elig, targ, wakes, rel, revLen, lastIn, lastRel>>

SetWake(m) ==
  /\ wmode # m
  /\ wmode' = m
  /\ UNCHANGED <<paused, tok, revoked, seq, gen, held, pend, elig, targ, wakes, rel, revLen, lastIn, lastRel>>

ReleaseRead ==
  /\ rel = NoT /\ held # {} /\ ~revoked
  /\ rel' = CHOOSE h \in held : TRUE
  /\ UNCHANGED <<wmode, paused, tok, revoked, seq, gen, held, pend, elig, targ, wakes, revLen, lastIn, lastRel>>

ReleaseCommit ==
  /\ rel # NoT
  /\ LET row == {h \in held : h[3] = rel[3]}
         cur == CHOOSE h \in row : TRUE
         go  == row # {} /\ ~revoked /\ ~paused /\ tok > 0 /\ wmode # "manual" /\ (wmode = "all" \/ cur[1] \in targ)
     IN /\ wakes' = IF go THEN Append(wakes, cur[1]) ELSE wakes
        /\ held' = IF go THEN {} ELSE held
        /\ pend' = IF go THEN {} ELSE pend
        /\ targ' = IF go THEN {} ELSE targ
        /\ tok' = IF go THEN tok - 1 ELSE tok
        /\ lastRel' = IF go THEN <<"auto", Len(wakes') - Len(wakes), paused \/ tok = 0, wmode,
                                   Bound(wakes', cur[3]) /\ cur[3] = rel[3], cur[1] \in targ>> ELSE lastRel
  /\ rel' = NoT
  /\ UNCHANGED <<wmode, paused, revoked, seq, gen, elig, revLen, lastIn>>

AdminRelease ==
  /\ held # {} /\ ~revoked /\ wmode # "manual"
  /\ LET cur == CHOOSE h \in held : TRUE
     IN /\ (wmode = "all" \/ cur[1] \in targ)
        /\ wakes' = Append(wakes, cur[1])
        /\ held' = {} /\ pend' = {} /\ targ' = {}
        /\ lastRel' = <<"admin", Len(wakes') - Len(wakes), paused \/ tok = 0, wmode,
                        Bound(wakes', cur[3]), cur[1] \in targ>>
  /\ UNCHANGED <<wmode, paused, tok, revoked, seq, gen, elig, rel, revLen, lastIn>>

Revoke ==
  /\ ~revoked
  /\ revoked' = TRUE /\ held' = {} /\ pend' = {} /\ targ' = {} /\ rel' = NoT
  /\ revLen' = Len(wakes)
  /\ UNCHANGED <<wmode, paused, tok, seq, gen, elig, wakes, lastIn, lastRel>>

HeldAct ==
  \/ \E t \in BOOLEAN, s \in BOOLEAN : Post(t, s)
  \/ Refill \/ Toggle \/ \E m \in WakeModes : SetWake(m)
  \/ ReleaseRead \/ ReleaseCommit \/ AdminRelease \/ Revoke

Request ==
  /\ ast = "none"
  /\ ast' = IF artOk THEN "pending" ELSE "none"
  /\ reqRec' = <<artOk, ast' # "none">>
  /\ UNCHANGED <<late, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec>>

Decide(who, k) ==
  /\ ast \in Open /\ lock = {}
  /\ LET ok  == who = "rh" /\ ~late /\ (k # "clarify" \/ ast = "pending")
         nxt == IF ~ok THEN (IF late THEN "expired" ELSE ast)
                ELSE CASE k = "approve" -> "approved"
                       [] k = "decline" -> "declined"
                       [] OTHER         -> "clarify"
     IN /\ ast' = nxt
        /\ decs' = IF ok THEN Append(decs, <<who, k>>) ELSE decs
        /\ decGhost' = IF ok THEN decGhost \cup {<<who, k, Len(decs) + 1>>} ELSE decGhost
        /\ lastDec' = <<who, k, ast, ok, late>>
        /\ term' = IF term = None /\ nxt \in Terminal THEN nxt ELSE term
  /\ UNCHANGED <<late, artOk, reqOpen, blocked, lock, cph, ncons, lastCons, reqRec>>

Cancel ==
  /\ ast \in Open /\ lock = {}
  /\ ast' = "cancelled"
  /\ term' = IF term = None THEN "cancelled" ELSE term
  /\ UNCHANGED <<late, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, lastCons, lastDec, reqRec>>

Tick ==
  /\ ~late /\ ast # "none" /\ lock = {}
  /\ late' = TRUE
  /\ UNCHANGED <<ast, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>

Sweep ==
  /\ late /\ ast \in Live /\ lock = {}
  /\ ast' = "expired"
  /\ term' = IF term = None THEN "expired" ELSE term
  /\ UNCHANGED <<late, artOk, reqOpen, blocked, lock, cph, ncons, decs, decGhost, lastCons, lastDec, reqRec>>

RevokeArtefact ==
  /\ artOk /\ lock = {}
  /\ artOk' = FALSE
  /\ UNCHANGED <<ast, late, reqOpen, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>

CloseLinked ==
  /\ reqOpen /\ lock = {}
  /\ reqOpen' = FALSE
  /\ UNCHANGED <<ast, late, artOk, blocked, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>

Tighten ==
  /\ ~blocked /\ lock = {}
  /\ blocked' = TRUE
  /\ UNCHANGED <<ast, late, artOk, reqOpen, lock, cph, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>

ConsumeRead(k, bound) ==
  /\ cph[k] = NoT /\ lock = {} /\ ast # "none"
  /\ lock' = lock \cup {k}
  /\ cph' = [cph EXCEPT ![k] = <<ast = "approved" /\ ~late /\ artOk /\ reqOpen /\ ~blocked /\ bound, bound>>]
  /\ UNCHANGED <<ast, late, artOk, reqOpen, blocked, ncons, decs, decGhost, term, lastCons, lastDec, reqRec>>

ConsumeCommit(k) ==
  /\ cph[k] # NoT /\ k \in lock
  /\ LET ok  == cph[k][1]
         nxt == IF ok THEN "consumed" ELSE IF late /\ ast \in Live THEN "expired" ELSE ast
     IN /\ ast' = nxt
        /\ ncons' = IF ok THEN ncons + 1 ELSE ncons
        /\ term' = IF term = None /\ nxt \in Terminal THEN nxt ELSE term
        /\ lastCons' = <<ok, ast = "approved", ~late, artOk, reqOpen, ~blocked, cph[k][2]>>
  /\ lock' = lock \ {k}
  /\ cph' = [cph EXCEPT ![k] = NoT]
  /\ UNCHANGED <<late, artOk, reqOpen, blocked, decs, decGhost, lastDec, reqRec>>

ApprAct ==
  \/ Request
  \/ \E who \in Actors, k \in DKinds : Decide(who, k)
  \/ Cancel \/ Tick \/ Sweep \/ RevokeArtefact \/ CloseLinked \/ Tighten
  \/ \E k \in Consumers, b \in BOOLEAN : ConsumeRead(k, b)
  \/ \E k \in Consumers : ConsumeCommit(k)

Event(e) ==
  CASE e = "hopRefused"        -> lastSend' # NoT /\ lastSend' # lastSend /\ ~lastSend'[1] /\ lastSend'[11] /\ lastSend'[2] > lastSend'[3]
    [] e = "budgetRefused"     -> lastSend' # NoT /\ lastSend' # lastSend /\ ~lastSend'[1] /\ lastSend'[11] /\ lastSend'[2] <= lastSend'[3] /\ ~lastSend'[10]
    [] e = "transitionRefused" -> lastSend' # NoT /\ lastSend' # lastSend /\ ~lastSend'[1] /\ ~lastSend'[11]
    [] e = "burstRefused"      -> lastSend' # NoT /\ lastSend' # lastSend /\ ~lastSend'[1] /\ lastSend'[10]
    [] e = "tightened"         -> lastSend' # NoT /\ lastSend' # lastSend /\ lastSend'[1] /\ lastSend'[3] < pol["ws"].h
    [] e = "concurrent"        -> ph'["x"] # NoT /\ ph'["y"] # NoT
    [] e = "coalesced"         -> \E h \in held' : h[2] >= 2
    [] e = "released"          -> lastRel' # lastRel /\ lastRel'[1] = "auto"
    [] e = "adminReleased"     -> lastRel' # lastRel /\ lastRel'[1] = "admin"
    [] e = "manualHeld"        -> wmode # "manual" /\ wmode' = "manual" /\ held' # {}
    [] e = "mentionsHeld"      -> wmode = "all" /\ wmode' = "mentions" /\ \E h \in held' : h[1] \notin targ
    [] e = "revokedHeld"       -> ~revoked /\ revoked' /\ held # {}
    [] e = "skipped"           -> lastIn' # NoT /\ seq' > seq /\ lastIn'[3] = "mentions" /\ ~lastIn'[1] /\ ~lastIn'[2] /\ lastIn'[4] = "none"
    [] e = "consumed"          -> ncons' > ncons
    [] e = "replayRefused"     -> ast = "consumed" /\ lastCons' # lastCons /\ ~lastCons'[1]
    [] e = "staleRevoked"      -> lastCons' # lastCons /\ ~lastCons'[1] /\ lastCons'[2] /\ ~lastCons'[4]
    [] e = "staleTightened"    -> lastCons' # lastCons /\ ~lastCons'[1] /\ lastCons'[2] /\ ~lastCons'[6]
    [] e = "staleTerminal"     -> lastCons' # lastCons /\ ~lastCons'[1] /\ lastCons'[2] /\ ~lastCons'[5]
    [] e = "lazyExpired"       -> ast \in Live /\ ast' = "expired" /\ lock # {}
    [] e = "swept"             -> ast = "approved" /\ ast' = "expired" /\ lock = {}
    [] e = "clarified"         -> ast = "clarify" /\ ast' = "approved"
    [] OTHER                   -> lastDec' # NoT /\ lastDec' # lastDec /\ lastDec'[1] # "rh" /\ ~lastDec'[4]

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed = None THEN hit ELSE hit \cup {e \in Probes : Event(e)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, budgetVars, heldVars, apprVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ mode = "budget" /\ BudgetAct /\ UNCHANGED <<mode, heldVars, apprVars>> /\ Trace
  \/ mode = "held" /\ HeldAct /\ UNCHANGED <<mode, budgetVars, apprVars>> /\ Trace
  \/ mode = "approval" /\ ApprAct /\ UNCHANGED <<mode, budgetVars, heldVars>> /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

HopWithinCap        == lastSend # NoT /\ lastSend[1] /\ lastSend[11] => lastSend[2] <= lastSend[3]
WorkflowWithinCap   == lastSend # NoT /\ lastSend[1] => lastSend[4] <= lastSend[5]
BurstRowMatches     == \A a \in Agents : burst[a] = RootsSince(msgs, wfrom, a)
BurstWithinCap      == \A a \in Agents : RootsSince(msgs, wfrom, a) <= BurstCap
LowerNeverWidens    == lastSend # NoT => lastSend[7]
EffectiveIsMeet     == lastSend # NoT => lastSend[8]
RefusedKeepsLog     == lastSend # NoT => lastSend[9]
BudgetRowMatches    == \A c \in 1..MaxMsg : wfc[c] = AgentCount(msgs, c)
HumanResets         == \A i \in 1..Len(msgs) : msgs[i][1] = "h" => msgs[i][3] = 0 /\ msgs[i][4] = i
HopIsChainDepth     == \A i \in 1..Len(msgs) : msgs[i][1] \in Agents =>
                         msgs[i][3] = IF ~msgs[i][5] THEN msgs[msgs[i][2]][3]
                                      ELSE IF msgs[i][2] = 0 THEN 1 ELSE msgs[msgs[i][2]][3] + 1
CausesPrecede       == \A i \in 1..Len(msgs) : msgs[i][2] < i
WorkflowKeyInherited == \A i \in 1..Len(msgs) :
                          msgs[i][4] = IF msgs[i][1] = "h" \/ msgs[i][2] = 0 THEN i ELSE msgs[msgs[i][2]][4]

OneHeldRow          == Cardinality(held) <= 1
HeldTracksLatest    == \A h \in held : pend # {} /\ h[1] = Max(pend) /\ h[2] = Cardinality(pend)
HeldOnlyWhenNeeded  == held = {} <=> pend = {}
EligibleOnly        == lastIn # NoT /\ lastIn[4] # "none" =>
                         ~lastIn[2] /\ (lastIn[3] = "all" \/ (lastIn[3] = "mentions" /\ lastIn[1]))
SelfSuppressed      == lastIn # NoT /\ lastIn[2] => lastIn[4] = "none"
NoWakeWhileGated    == /\ lastIn # NoT /\ lastIn[4] = "wake" => ~lastIn[5]
                       /\ lastRel # NoT /\ lastRel[1] = "auto" => ~lastRel[3]
NoBypassWhileHeld   == lastIn # NoT /\ lastIn[4] = "wake" => ~lastIn[6]
GatedEntersPending  == lastIn # NoT /\ lastIn[7] /\ (lastIn[5] \/ lastIn[6]) => lastIn[8]
NoReleaseInManual   == lastRel # NoT => lastRel[4] # "manual"
ReleaseMatchesTarget == lastRel # NoT /\ lastRel[4] = "mentions" => lastRel[6]
ReleaseSendsOne     == lastRel # NoT => lastRel[2] = 1
WakesUnique         == \A i, j \in 1..Len(wakes) : i < j => wakes[i] # wakes[j]
ReleaseBindsPending == lastRel # NoT => lastRel[5]
NoLostEligible      == \A n \in elig : revoked \/ n \in pend \/ \E i \in 1..Len(wakes) : wakes[i] >= n
SilentAfterRevoke   == revoked => Len(wakes) = revLen /\ held = {}

SingleUse           == ncons <= 1
NoStaleConsume      == lastCons # NoT /\ lastCons[1] =>
                         lastCons[2] /\ lastCons[3] /\ lastCons[4] /\ lastCons[5] /\ lastCons[6] /\ lastCons[7]
ConsumedWasApproved == ast = "consumed" => \E g \in decGhost : g[1] = "rh" /\ g[2] = "approve"
HumanApproverOnly   == \A g \in decGhost : g[1] = "rh"
DecisionsImmutable  == \A g \in decGhost : g[3] \in 1..Len(decs) /\ decs[g[3]] = <<g[1], g[2]>>
DecideOnlyOpen      == lastDec # NoT /\ lastDec[4] => lastDec[3] \in Open
NoLateDecision      == lastDec # NoT /\ lastDec[4] => ~lastDec[5]
TerminalIsFinal     == term # None => ast = term
RequestNeedsClean   == reqRec # NoT /\ reqRec[2] => reqRec[1]

Witness(w)               == armed # w \/ w \notin hit
WitnessHopRefused        == Witness("hopRefused")
WitnessBudgetRefused     == Witness("budgetRefused")
WitnessBurstRefused      == Witness("burstRefused")
WitnessTightened         == Witness("tightened")
WitnessConcurrent        == Witness("concurrent")
WitnessCoalesced         == Witness("coalesced")
WitnessReleased          == Witness("released")
WitnessAdminReleased     == Witness("adminReleased")
WitnessRevokedHeld       == Witness("revokedHeld")
WitnessSkipped           == Witness("skipped")
WitnessConsumed          == Witness("consumed")
WitnessStaleRevoked      == Witness("staleRevoked")
WitnessStaleTightened    == Witness("staleTightened")
WitnessStaleTerminal     == Witness("staleTerminal")
WitnessLazyExpired       == Witness("lazyExpired")
WitnessSwept             == Witness("swept")
WitnessClarified         == Witness("clarified")
WitnessForeignRefused    == Witness("foreignRefused")
WitnessTransitionRefused == Witness("transitionRefused")
WitnessManualHeld        == Witness("manualHeld")
WitnessReplayRefused     == Witness("replayRefused")
WitnessMentionsHeld      == Witness("mentionsHeld")
=============================================================================
