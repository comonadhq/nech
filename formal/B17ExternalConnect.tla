--------------------------- MODULE B17ExternalConnect ---------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS MaxSeq, MaxEpoch, MaxAtt, Cap, MaxTries

None     == "none"
NoT      == <<>>
Modes    == {"redeem", "scope", "life", "wake", "domain"}

Rdm      == {"r1", "r2"}
Invs     == {"i1", "i2"}
KeyOf    == [r \in Rdm |-> IF r = "r1" THEN "k1" ELSE "k2"]
Pcs      == {"idle", "row", "locked", "read", "done"}
Kinds    == {"token", "status", "unavailable", "quota"}

Statuses == {"none", "pending", "active", "blocked", "revoked"}
Cmds     == {"redeemwait", "redeemnow", "approve", "block", "unblock", "revoke"}
HModes   == {"none", "selected", "authorised"}
Seqs     == 1..MaxSeq
Toks     == {"t1", "t2"}
Conns    == {"ci", "cc"}
Payloads == {"full", "pointer"}

Cts      == {"c1", "c2"}
Doms     == {"d1", "d2"}
OrgOf    == [c \in Cts |-> IF c = "c1" THEN "A" ELSE "B"]
OwnerOf  == [d \in Doms |-> IF d = "d1" THEN "A" ELSE "B"]
Epochs   == 0..MaxEpoch
Atts     == 1..MaxAtt
VStates  == {"unverified", "pending", "verified", "failed"}

Probes   == {"redeemed", "replayed", "quota", "approved", "hiddenreply", "selected",
             "rotated", "unblocked", "pointer", "deadletter", "verified", "stale",
             "takeover"}

VARIABLES mode,
          invState, invExp, redeemer, invKey, tgt, capv, pc, snap, rowLock, wsLock,
          minted, tokens, tries, lastWrite, lastReply,
          cstatus, revokedAt, cur, credExp, lastAccess, lastCmd,
          needApproval, hmode, sel, head, rootOf, afterAct, activated, member, floor,
          inbox, lastObs, lastProbe,
          ciMode, expanded, deliveries, done, sendq, lastLoad, lastSent,
          dom, ep, att, vst, jobs, files, lastDone,
          armed, hit

redeemVars == <<invState, invExp, redeemer, invKey, tgt, capv, pc, snap, rowLock, wsLock,
                minted, tokens, tries, lastWrite, lastReply>>
lifeVars   == <<cstatus, revokedAt, cur, credExp, lastAccess, lastCmd>>
scopeVars  == <<needApproval, hmode, sel, head, rootOf, afterAct, activated, member, floor,
                inbox, lastObs, lastProbe>>
wakeVars   == <<ciMode, expanded, deliveries, done, sendq, lastLoad, lastSent>>
domVars    == <<dom, ep, att, vst, jobs, files, lastDone>>
vars       == <<mode, redeemVars, lifeVars, scopeVars, wakeVars, domVars, armed, hit>>

StatusVars == <<cstatus, revokedAt, cur, credExp, lastCmd, member, floor, activated>>

TypeOK ==
  /\ mode \in Modes
  /\ invState \in [Invs -> {"live", "revoked"}] /\ invExp \in [Invs -> BOOLEAN]
  /\ redeemer \in [Invs -> Rdm \cup {None}] /\ invKey \in [Invs -> {"k1", "k2", None}]
  /\ tgt \in [Rdm -> Invs] /\ capv \in 1..Cap /\ pc \in [Rdm -> Pcs]
  /\ snap \in [Rdm -> BOOLEAN \X BOOLEAN \X BOOLEAN \X BOOLEAN]
  /\ rowLock \in [Invs -> Rdm \cup {None}] /\ wsLock \in Rdm \cup {None}
  /\ minted \subseteq Invs \X Rdm /\ tokens \in [Invs -> 0..MaxTries]
  /\ tries \in [Rdm -> 0..MaxTries]
  /\ lastWrite \in {NoT} \cup (Invs \X BOOLEAN \X BOOLEAN)
  /\ lastReply \in {NoT} \cup (Kinds \X BOOLEAN \X BOOLEAN \X BOOLEAN)
  /\ cstatus \in Statuses /\ revokedAt \in BOOLEAN /\ cur \in Toks \cup {None}
  /\ credExp \in BOOLEAN
  /\ lastAccess \in {NoT} \cup (Statuses \X BOOLEAN \X BOOLEAN)
  /\ lastCmd \in {NoT} \cup (Cmds \X Statuses)
  /\ needApproval \in BOOLEAN /\ hmode \in HModes /\ sel \subseteq Seqs
  /\ head \in Seqs /\ rootOf \in [Seqs -> 0..MaxSeq] /\ afterAct \in [Seqs -> BOOLEAN]
  /\ activated \in BOOLEAN /\ member \in BOOLEAN /\ floor \in 0..MaxSeq
  /\ inbox \subseteq Seqs
  /\ lastObs \in {NoT} \cup (Seqs \X BOOLEAN)
  /\ lastProbe \in {NoT} \cup (BOOLEAN \X {"invalid", "nested", "ok"})
  /\ ciMode \in Payloads /\ expanded \subseteq Seqs /\ deliveries \subseteq Conns \X Seqs
  /\ done \subseteq Conns \X Seqs /\ sendq \subseteq Conns \X Seqs \X Payloads
  /\ lastLoad \in {NoT} \cup (Conns \X Payloads \X Statuses \X BOOLEAN \X BOOLEAN)
  /\ lastSent \in {NoT} \cup (Conns \X Payloads)
  /\ dom \in [Cts -> Doms \cup {None}] /\ ep \in [Cts -> Epochs]
  /\ att \in [Cts -> 0..MaxAtt] /\ vst \in [Cts -> VStates]
  /\ jobs \in [Cts -> SUBSET (Atts \X Epochs \X Doms)]
  /\ files \in [Doms -> SUBSET (Cts \X Epochs)]
  /\ lastDone \in {NoT} \cup (BOOLEAN \X VStates \X VStates \X BOOLEAN)
  /\ armed \in Probes \cup {None} /\ hit \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ invState = [i \in Invs |-> "live"] /\ invExp = [i \in Invs |-> FALSE]
  /\ redeemer = [i \in Invs |-> None] /\ invKey = [i \in Invs |-> None]
  /\ tgt \in IF mode = "redeem"
               THEN {[r \in Rdm |-> IF r = "r1" THEN "i1" ELSE x] : x \in Invs}
               ELSE {[r \in Rdm |-> "i1"]}
  /\ capv \in IF mode = "redeem" THEN 1..Cap ELSE {Cap}
  /\ pc = [r \in Rdm |-> "idle"] /\ snap = [r \in Rdm |-> <<FALSE, FALSE, FALSE, FALSE>>]
  /\ rowLock = [i \in Invs |-> None] /\ wsLock = None
  /\ minted = {} /\ tokens = [i \in Invs |-> 0] /\ tries = [r \in Rdm |-> 0]
  /\ lastWrite = NoT /\ lastReply = NoT
  /\ cstatus = IF mode = "wake" THEN "active" ELSE "none"
  /\ revokedAt = FALSE
  /\ cur = IF mode = "wake" THEN "t1" ELSE None
  /\ credExp = FALSE /\ lastAccess = NoT /\ lastCmd = NoT
  /\ needApproval \in IF mode \in {"scope", "life"} THEN BOOLEAN ELSE {FALSE}
  /\ hmode \in IF mode = "scope" THEN HModes ELSE {"none"}
  /\ sel = IF hmode = "selected" THEN {1} ELSE {}
  /\ head = 1 /\ rootOf = [s \in Seqs |-> 0] /\ afterAct = [s \in Seqs |-> FALSE]
  /\ activated = (mode = "wake") /\ member = (mode = "wake")
  /\ floor = IF mode = "wake" THEN 1 ELSE 0
  /\ inbox = {} /\ lastObs = NoT /\ lastProbe = NoT
  /\ ciMode \in IF mode = "wake" THEN Payloads ELSE {"full"}
  /\ expanded = {} /\ deliveries = {} /\ done = {} /\ sendq = {}
  /\ lastLoad = NoT /\ lastSent = NoT
  /\ dom = [c \in Cts |-> IF c = "c1" THEN "d1" ELSE None]
  /\ ep = [c \in Cts |-> IF c = "c1" THEN 1 ELSE 0]
  /\ att = [c \in Cts |-> 0]
  /\ vst = [c \in Cts |-> "unverified"] /\ jobs = [c \in Cts |-> {}]
  /\ files = [d \in Doms |-> {}] /\ lastDone = NoT
  /\ armed = None /\ hit = {}

LockRow(r) ==
  /\ pc[r] = "idle" /\ tries[r] < MaxTries
  /\ rowLock[tgt[r]] = None
  /\ rowLock' = [rowLock EXCEPT ![tgt[r]] = r]
  /\ pc' = [pc EXCEPT ![r] = "row"]
  /\ tries' = [tries EXCEPT ![r] = @ + 1]
  /\ UNCHANGED <<invState, invExp, redeemer, invKey, tgt, capv, snap, wsLock, minted, tokens,
                 lastWrite, lastReply>>

LockWs(r) ==
  /\ pc[r] = "row"
  /\ wsLock = None
  /\ wsLock' = r
  /\ pc' = [pc EXCEPT ![r] = "locked"]
  /\ UNCHANGED <<invState, invExp, redeemer, invKey, tgt, capv, snap, rowLock, minted, tokens,
                 tries, lastWrite, lastReply>>

ReadInv(r) ==
  /\ pc[r] = "locked"
  /\ snap' = [snap EXCEPT ![r] =
       <<invState[tgt[r]] = "live" /\ redeemer[tgt[r]] = None /\ ~invExp[tgt[r]],
         invExp[tgt[r]],
         Cardinality(minted) < capv,
         redeemer[tgt[r]] # None /\ invKey[tgt[r]] = KeyOf[r]>>]
  /\ pc' = [pc EXCEPT ![r] = "read"]
  /\ UNCHANGED <<invState, invExp, redeemer, invKey, tgt, capv, rowLock, wsLock, minted, tokens,
                 tries, lastWrite, lastReply>>

WriteInv(r) ==
  /\ pc[r] = "read"
  /\ LET i == tgt[r]
         k == IF snap[r][4] THEN "status"
              ELSE IF ~snap[r][1] THEN "unavailable"
              ELSE IF ~snap[r][3] THEN "quota"
              ELSE "token"
     IN /\ minted' = IF k = "token" THEN minted \cup {<<i, r>>} ELSE minted
        /\ redeemer' = IF k = "token" THEN [redeemer EXCEPT ![i] = r] ELSE redeemer
        /\ invKey' = IF k = "token" THEN [invKey EXCEPT ![i] = KeyOf[r]] ELSE invKey
        /\ tokens' = IF k = "token" THEN [tokens EXCEPT ![i] = @ + 1] ELSE tokens
        /\ lastWrite' = IF k = "token" THEN <<i, invState[i] = "revoked", snap[r][2]>>
                        ELSE lastWrite
        /\ lastReply' = <<k, redeemer[i] # None /\ invKey[i] = KeyOf[r], snap[r][1],
                          Cardinality(minted) < capv>>
        /\ rowLock' = [rowLock EXCEPT ![i] = None]
  /\ wsLock' = None
  /\ pc' = [pc EXCEPT ![r] = "done"]
  /\ UNCHANGED <<invState, invExp, tgt, capv, snap, tries>>

RetryRedeem(r) ==
  /\ pc[r] = "done" /\ tries[r] < MaxTries
  /\ pc' = [pc EXCEPT ![r] = "idle"]
  /\ UNCHANGED <<invState, invExp, redeemer, invKey, tgt, capv, snap, rowLock, wsLock, minted,
                 tokens, tries, lastWrite, lastReply>>

RevokeInv(i) ==
  /\ rowLock[i] = None
  /\ invState[i] = "live" /\ redeemer[i] = None
  /\ invState' = [invState EXCEPT ![i] = "revoked"]
  /\ UNCHANGED <<invExp, redeemer, invKey, tgt, capv, pc, snap, rowLock, wsLock, minted, tokens,
                 tries, lastWrite, lastReply>>

ExpireInv(i) ==
  /\ ~invExp[i]
  /\ invExp' = [invExp EXCEPT ![i] = TRUE]
  /\ UNCHANGED <<invState, redeemer, invKey, tgt, capv, pc, snap, rowLock, wsLock, minted, tokens,
                 tries, lastWrite, lastReply>>

RedeemAct ==
  /\ mode = "redeem"
  /\ \/ \E r \in Rdm : LockRow(r) \/ LockWs(r) \/ ReadInv(r) \/ WriteInv(r) \/ RetryRedeem(r)
     \/ \E i \in Invs : RevokeInv(i) \/ ExpireInv(i)
  /\ UNCHANGED <<mode, lifeVars, scopeVars, wakeVars, domVars>>

Activate ==
  /\ member' = TRUE
  /\ floor' = IF hmode = "authorised" THEN 0 ELSE head
  /\ activated' = TRUE

TargetOf(c) == CASE c = "redeemwait" -> "pending"
                 [] c = "block"      -> "blocked"
                 [] c = "revoke"     -> "revoked"
                 [] OTHER            -> "active"

Redeem ==
  /\ cstatus = "none"
  /\ cstatus' = IF needApproval THEN "pending" ELSE "active"
  /\ cur' = "t1"
  /\ IF needApproval THEN UNCHANGED <<member, floor, activated>> ELSE Activate
  /\ lastCmd' = <<IF needApproval THEN "redeemwait" ELSE "redeemnow", cstatus'>>
  /\ UNCHANGED <<revokedAt, credExp>>

Approve ==
  /\ cstatus = "pending"
  /\ cstatus' = "active"
  /\ Activate
  /\ lastCmd' = <<"approve", cstatus'>>
  /\ UNCHANGED <<revokedAt, cur, credExp>>

Block ==
  /\ cstatus = "active"
  /\ cstatus' = "blocked"
  /\ lastCmd' = <<"block", cstatus'>>
  /\ UNCHANGED <<revokedAt, cur, credExp, member, floor, activated>>

Unblock ==
  /\ cstatus = "blocked"
  /\ cstatus' = "active"
  /\ lastCmd' = <<"unblock", cstatus'>>
  /\ UNCHANGED <<revokedAt, cur, credExp, member, floor, activated>>

Revoke ==
  /\ cstatus \in {"pending", "active", "blocked"}
  /\ cstatus' = "revoked" /\ revokedAt' = TRUE /\ cur' = None /\ member' = FALSE
  /\ lastCmd' = <<"revoke", cstatus'>>
  /\ UNCHANGED <<credExp, floor, activated>>

Rotate ==
  /\ cstatus \in {"pending", "active", "blocked"} /\ cur = "t1"
  /\ cur' = "t2" /\ credExp' = FALSE
  /\ UNCHANGED <<cstatus, revokedAt, lastCmd, member, floor, activated>>

Expire ==
  /\ cur # None /\ ~credExp
  /\ credExp' = TRUE
  /\ UNCHANGED <<cstatus, revokedAt, cur, lastCmd, member, floor, activated>>

RootOf(s) == IF rootOf[s] = 0 THEN s ELSE rootOf[s]
Win(s)    == RootOf(s) > floor \/ RootOf(s) \in sel
Ref(s)    == \/ hmode = "authorised"
             \/ afterAct[RootOf(s)]
             \/ hmode = "selected" /\ RootOf(s) \in sel
SActive   == cstatus = "active" /\ member

Post(r) ==
  /\ head < MaxSeq
  /\ \/ r = 0
     \/ r \in 1..head /\ rootOf[r] = 0
  /\ head' = head + 1
  /\ rootOf' = [rootOf EXCEPT ![head + 1] = r]
  /\ afterAct' = [afterAct EXCEPT ![head + 1] = activated]

SPost(r) ==
  /\ Post(r)
  /\ inbox' = IF SActive /\ ((IF r = 0 THEN head + 1 ELSE r) > floor \/ r \in sel)
                THEN inbox \cup {head + 1} ELSE inbox
  /\ UNCHANGED <<lastObs, lastProbe>>

ObsRest == <<head, rootOf, afterAct, inbox, lastProbe>>

ReadFeed(s)    == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadLive(s)    == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadProfile(s) == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadLinked(s)  == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadFrame(s)   == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadExport(s)  == SActive /\ Win(s) /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest
ReadInbox(s)   == SActive /\ s \in inbox /\ lastObs' = <<s, Ref(s)>> /\ UNCHANGED ObsRest

Probe(x) ==
  /\ SActive /\ x \in Seqs
  /\ lastProbe' = <<x <= head /\ Ref(x),
                    IF x > head THEN "invalid"
                    ELSE IF ~Win(x) THEN "invalid"
                    ELSE IF rootOf[x] # 0 THEN "nested"
                    ELSE "ok">>
  /\ UNCHANGED <<head, rootOf, afterAct, inbox, lastObs>>

ScopeAct ==
  /\ mode = "scope"
  /\ \/ (Redeem \/ Approve) /\ UNCHANGED <<head, rootOf, afterAct, inbox, lastObs, lastProbe>>
     \/ /\ \/ \E r \in 0..MaxSeq : SPost(r)
           \/ \E s \in 1..head : \/ ReadFeed(s) \/ ReadLive(s) \/ ReadProfile(s)
                                 \/ ReadLinked(s) \/ ReadFrame(s) \/ ReadExport(s)
                                 \/ ReadInbox(s)
           \/ \E x \in Seqs : Probe(x)
        /\ UNCHANGED StatusVars
  /\ UNCHANGED <<mode, redeemVars, lastAccess, needApproval, hmode, sel, wakeVars, domVars>>

LRead(t)   == cstatus = "active" /\ cur = t /\ ~credExp /\ lastAccess' = <<cstatus, cur = t, credExp>>
LFrame(t)  == cstatus = "active" /\ cur = t /\ ~credExp /\ lastAccess' = <<cstatus, cur = t, credExp>>
LWrite(t)  == cstatus = "active" /\ cur = t /\ ~credExp /\ lastAccess' = <<cstatus, cur = t, credExp>>
LExport(t) == cstatus = "active" /\ cur = t /\ ~credExp /\ lastAccess' = <<cstatus, cur = t, credExp>>

LifeAct ==
  /\ mode = "life"
  /\ \/ /\ Redeem \/ Approve \/ Block \/ Unblock \/ Revoke \/ Rotate \/ Expire
        /\ UNCHANGED lastAccess
     \/ /\ \E t \in Toks : LRead(t) \/ LWrite(t) \/ LFrame(t) \/ LExport(t)
        /\ UNCHANGED StatusVars
  /\ UNCHANGED <<mode, redeemVars, needApproval, hmode, sel, head, rootOf, afterAct, inbox,
                 lastObs, lastProbe, wakeVars, domVars>>

WTarget == cstatus = "active" /\ cur # None /\ ~credExp /\ member

WExpand(s) ==
  /\ s \in 1..head /\ s \notin expanded
  /\ expanded' = expanded \cup {s}
  /\ deliveries' = deliveries \cup {<<"ci", s>>}
                   \cup (IF WTarget /\ Win(s) THEN {<<"cc", s>>} ELSE {})
  /\ UNCHANGED <<done, sendq, lastLoad, lastSent>>

WClaim(d) ==
  /\ d \in deliveries /\ d \notin done
  /\ done' = done \cup {d}
  /\ LET p == IF d[1] = "cc" THEN "pointer" ELSE ciMode
     IN IF d[1] = "ci" \/ (WTarget /\ Win(d[2]))
          THEN /\ sendq' = sendq \cup {<<d[1], d[2], p>>}
               /\ lastLoad' = <<d[1], p, cstatus, Ref(d[2]),
                                cur # None /\ ~credExp /\ member>>
          ELSE UNCHANGED <<sendq, lastLoad>>
  /\ UNCHANGED <<expanded, deliveries, lastSent>>

WSend(q) ==
  /\ q \in sendq
  /\ sendq' = sendq \ {q}
  /\ lastSent' = <<q[1], q[3]>>
  /\ UNCHANGED <<expanded, deliveries, done, lastLoad>>

WakeAct ==
  /\ mode = "wake"
  /\ \/ /\ Block \/ Unblock \/ Revoke \/ Expire
        /\ UNCHANGED <<head, rootOf, afterAct, expanded, deliveries, done, sendq, lastLoad,
                       lastSent>>
     \/ /\ \E r \in 0..MaxSeq : Post(r)
        /\ UNCHANGED <<StatusVars, expanded, deliveries, done, sendq, lastLoad, lastSent>>
     \/ /\ \/ \E s \in Seqs : WExpand(s)
           \/ \E d \in deliveries : WClaim(d)
           \/ \E q \in sendq : WSend(q)
        /\ UNCHANGED <<StatusVars, head, rootOf, afterAct>>
  /\ UNCHANGED <<mode, redeemVars, lastAccess, needApproval, hmode, sel, inbox, lastObs,
                 lastProbe, ciMode, domVars>>

DSetDomain(d) ==
  /\ ep["c2"] < MaxEpoch
  /\ dom' = [dom EXCEPT !["c2"] = d]
  /\ ep' = [ep EXCEPT !["c2"] = @ + 1]
  /\ vst' = [vst EXCEPT !["c2"] = "unverified"]
  /\ UNCHANGED <<att, jobs, files, lastDone>>

DPublish(d, c) ==
  /\ OwnerOf[d] = OrgOf[c] /\ dom[c] = d /\ <<c, ep[c]>> \notin files[d]
  /\ files' = [files EXCEPT ![d] = @ \cup {<<c, ep[c]>>}]
  /\ UNCHANGED <<dom, ep, att, vst, jobs, lastDone>>

DBegin(c) ==
  /\ dom[c] # None /\ att[c] < MaxAtt
  /\ att' = [att EXCEPT ![c] = @ + 1]
  /\ vst' = [vst EXCEPT ![c] = "pending"]
  /\ jobs' = [jobs EXCEPT ![c] = @ \cup {<<att[c] + 1, ep[c], dom[c]>>}]
  /\ UNCHANGED <<dom, ep, files, lastDone>>

DComplete(c, j) ==
  /\ j \in jobs[c]
  /\ LET live == j[1] = att[c] /\ j[2] = ep[c]
         m    == <<c, j[2]>> \in files[j[3]]
     IN vst' = [x \in Cts |-> IF x = c /\ live
                                THEN (IF m THEN "verified" ELSE "failed")
                                ELSE vst[x]]
  /\ jobs' = [jobs EXCEPT ![c] = @ \ {j}]
  /\ lastDone' = <<j[1] # att[c] \/ j[2] # ep[c], vst[c], vst'[c],
                   <<c, j[2]>> \in files[j[3]]>>
  /\ UNCHANGED <<dom, ep, att, files>>

DomainAct ==
  /\ mode = "domain"
  /\ \/ \E d \in Doms : DSetDomain(d)
     \/ \E d \in Doms, c \in Cts : DPublish(d, c)
     \/ \E c \in Cts : DBegin(c)
     \/ \E c \in Cts : \E j \in jobs[c] : DComplete(c, j)
  /\ UNCHANGED <<mode, redeemVars, lifeVars, scopeVars, wakeVars>>

Event(e) ==
  CASE e = "redeemed"    -> \E i \in Invs : tokens'[i] > tokens[i]
    [] e = "replayed"    -> \E r \in Rdm : pc[r] = "read" /\ pc'[r] = "done"
                                            /\ lastReply'[1] = "status"
    [] e = "quota"       -> \E r \in Rdm : pc[r] = "read" /\ pc'[r] = "done"
                                            /\ lastReply'[1] = "quota"
    [] e = "approved"    -> needApproval /\ lastObs = NoT /\ lastObs' # NoT
    [] e = "hiddenreply" -> /\ hmode = "none" /\ activated /\ head' = head + 1
                            /\ rootOf'[head'] # 0 /\ ~afterAct[rootOf'[head']]
    [] e = "selected"    -> /\ hmode = "selected" /\ lastObs' # NoT /\ lastObs' # lastObs
                            /\ RootOf(lastObs'[1]) \in sel
    [] e = "rotated"     -> cur = "t1" /\ cur' = "t2"
    [] e = "unblocked"   -> cstatus = "blocked" /\ cstatus' = "active"
    [] e = "pointer"     -> lastSent' = <<"cc", "pointer">> /\ lastSent # lastSent'
    [] e = "deadletter"  -> \E d \in deliveries : d[1] = "cc" /\ d \notin done
                                                  /\ d \in done' /\ sendq' = sendq
    [] e = "verified"    -> \E c \in Cts : vst[c] # "verified" /\ vst'[c] = "verified"
    [] e = "stale"       -> \E c \in Cts : \E j \in jobs[c] : j \notin jobs'[c] /\ j[2] # ep[c]
    [] OTHER             -> \E c \in Cts : \E j \in jobs[c] : /\ j \notin jobs'[c]
                                                              /\ j[2] = ep[c]
                                                              /\ j[1] # att[c]

Trace ==
  /\ armed' = armed
  /\ hit' = IF armed = None THEN hit ELSE hit \cup {e \in Probes : Event(e)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<mode, redeemVars, lifeVars, scopeVars, wakeVars, domVars, hit>>

Idle == UNCHANGED vars

Next ==
  \/ (RedeemAct \/ ScopeAct \/ LifeAct \/ WakeAct \/ DomainAct) /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

OneContactPerInvitation  == \A i \in Invs : Cardinality({p \in minted : p[1] = i}) <= 1
OneTokenPerInvitation    == \A i \in Invs : tokens[i] <= 1
CapNeverExceeded         == Cardinality(minted) <= capv
NoRedeemAfterRevoke      == lastWrite # NoT => ~lastWrite[2]
NoRedeemAfterExpiry      == lastWrite # NoT => ~lastWrite[3]
StatusOnlyToKeyHolder    == lastReply # NoT /\ lastReply[1] = "status" => lastReply[2]
ReplayGetsStatus         == lastReply # NoT /\ lastReply[2] => lastReply[1] = "status"
FullCapGetsQuota         == lastReply # NoT /\ ~lastReply[2] /\ lastReply[3] /\ ~lastReply[4]
                              => lastReply[1] = "quota"
ResponsePrecedence       == lastReply # NoT /\ ~lastReply[2] /\ ~lastReply[3]
                              => lastReply[1] = "unavailable"

NoAccessWhileInactive    == lastAccess # NoT =>
                              lastAccess[1] = "active" /\ lastAccess[2] /\ ~lastAccess[3]
RevokedIsTerminal        == revokedAt => cstatus = "revoked"
RevokedHasNoCredential   == cstatus = "revoked" => cur = None /\ ~member
PendingNoMembership      == cstatus \in {"none", "pending"} => ~member
LifecycleFollowsTable    == lastCmd # NoT => lastCmd[2] = TargetOf(lastCmd[1])

NoHiddenObservation      == lastObs # NoT => lastObs[2]
NoProbeOracle            == lastProbe # NoT /\ ~lastProbe[1] => lastProbe[2] = "invalid"
InboxOnlyVisible         == \A s \in inbox : Ref(s)
InboxComplete            == mode = "scope" =>
                              \A s \in 1..head : afterAct[s] /\ Win(s) => s \in inbox

ExpandOnlyVisible        == \A d \in deliveries : d[1] = "cc" => Ref(d[2])
PayloadMatchesMode       == \A q \in sendq : q[1] = "cc" => q[3] = "pointer"
PointerNeverCarriesBody  == lastSent # NoT /\ lastSent[1] = "cc" => lastSent[2] = "pointer"
LoadOnlyWhileActive      == lastLoad # NoT /\ lastLoad[1] = "cc" =>
                              lastLoad[3] = "active" /\ lastLoad[4] /\ lastLoad[5]
InternalKeepsMode        == /\ \A q \in sendq : q[1] = "ci" => q[3] = ciMode
                            /\ lastSent # NoT /\ lastSent[1] = "ci" => lastSent[2] = ciMode

VerifiedImpliesOwnership == \A c \in Cts : vst[c] = "verified" =>
                              dom[c] # None /\ OwnerOf[dom[c]] = OrgOf[c]
VerifiedImpliesPublished == \A c \in Cts : vst[c] = "verified" =>
                              dom[c] # None /\ <<c, ep[c]>> \in files[dom[c]]
StaleCompletionKeepsState == lastDone # NoT /\ lastDone[1] => lastDone[2] = lastDone[3]
PendingIffCurrentAttempt == \A c \in Cts :
                              vst[c] = "pending" <=> \E j \in jobs[c] : j[1] = att[c] /\ j[2] = ep[c]
LatestMatchSucceeds      == lastDone # NoT /\ ~lastDone[1] => (lastDone[3] = "verified" <=> lastDone[4])

Witness(w)         == armed # w \/ w \notin hit
WitnessRedeemed    == Witness("redeemed")
WitnessReplayed    == Witness("replayed")
WitnessQuota       == Witness("quota")
WitnessApproved    == Witness("approved")
WitnessHiddenReply == Witness("hiddenreply")
WitnessSelected    == Witness("selected")
WitnessRotated     == Witness("rotated")
WitnessUnblocked   == Witness("unblocked")
WitnessPointer     == Witness("pointer")
WitnessDeadLetter  == Witness("deadletter")
WitnessVerified    == Witness("verified")
WitnessStale       == Witness("stale")
WitnessTakeover    == Witness("takeover")
=============================================================================
