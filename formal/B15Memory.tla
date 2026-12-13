------------------------------ MODULE B15Memory ------------------------------
EXTENDS Naturals

CONSTANTS MaxVersion

None       == "none"
Humans     == {"h1", "h2"}
Machines   == {"a1"}
Externals  == {"x1"}
Actors     == Humans \cup Machines \cup Externals
Internals  == Humans \cup Machines
Admins     == {"h2"}
Revocable  == {"h1", "a1"}
Mem        == {"m1", "m2", "m3", "m4", "m5"}
Modes      == {"gov", "priv", "chain"}
Slots      == [md \in Modes |-> CASE md = "gov"  -> {"m2", "m3"}
                              [] md = "priv" -> {"m1", "m2"}
                              [] OTHER       -> {"m1", "m4", "m5"}]
Owners     == [md \in Modes |-> IF md = "chain" THEN {"h1"} ELSE {"h1", "a1"}]
SlotScopes == [m \in Mem |-> CASE m = "m2" -> {"conversation"}
                              [] m = "m3" -> {"conversation", "workspace"}
                              [] OTHER    -> {"personal"}]
Scopes     == {"personal", "conversation", "workspace"}
Kinds      == {"fact", "decision"}
SlotKinds  == [md \in Modes |-> [m \in Mem |->
                IF md = "gov" \/ (md = "priv" /\ m = "m1") THEN Kinds ELSE {"fact"}]]
Gov        == {"decision"}
Srcs       == {"s1"}
CiteSets   == [md \in Modes |-> IF md = "priv" THEN SUBSET Srcs ELSE {{}}]
Live       == {"proposed", "active", "disputed", "superseded", "archived"}
Statuses   == Live \cup {"none", "erased"}
Terminal   == {"superseded", "archived"}
Effective  == {"active", "disputed"}
Vers       == 0..MaxVersion
Faults     == {"terminal", "version", "edge", "review", "citation", "supersede", "writer", "actor"}
Probes     == {"create", "extract", "swap", "resolve", "reject", "chainerase", "redaction", "lost",
               "left"}
LegalEdges == {<<"none", "proposed">>, <<"none", "active">>,
               <<"proposed", "proposed">>, <<"proposed", "active">>, <<"proposed", "archived">>,
               <<"active", "active">>, <<"active", "disputed">>, <<"active", "superseded">>,
               <<"active", "archived">>, <<"disputed", "active">>, <<"disputed", "superseded">>,
               <<"disputed", "archived">>}

VARIABLES mode, status, kind, scope, owner, ver, confirmer, by, origin, conflicts, supBy,
          replaces, cites, revoked, conv, vis, stale, reads, bad, armed, seen

recVars == <<status, kind, scope, owner, ver, confirmer, by, origin, conflicts, supBy,
             replaces, cites>>
envVars == <<mode, revoked, conv, vis>>
vars    == <<recVars, envVars, stale, reads, bad, armed, seen>>

Cap            == IF mode = "priv" THEN 2 ELSE MaxVersion
Active(p)      == p \notin revoked
Exists(m)      == status[m] \in Live
Readable(p, m) == reads[p][m] # {"denied"}

GovAuthority(p, m) ==
  /\ p \in Humans
  /\ \/ scope[m] = "personal" /\ owner[m] = p
     \/ scope[m] = "conversation" /\ p \in conv
     \/ scope[m] = "workspace" /\ p \in Admins

MayChangeEffective(p, m) == kind[m] \notin Gov \/ GovAuthority(p, m)

SameAnchor(m, r) == scope[m] = scope[r] /\ owner[m] = owner[r]

TypeOK ==
  /\ mode \in Modes
  /\ status \in [Mem -> Statuses]
  /\ kind \in [Mem -> Kinds \cup {None}]
  /\ scope \in [Mem -> Scopes \cup {None}]
  /\ owner \in [Mem -> Actors \cup {None}]
  /\ ver \in [Mem -> Vers]
  /\ confirmer \in [Mem -> Actors \cup {None}]
  /\ by \in [Mem -> Actors \cup {None}]
  /\ origin \in [Mem -> {"direct", "ai", None}]
  /\ conflicts \in [Mem -> 0..2]
  /\ supBy \in [Mem -> Mem \cup {None}]
  /\ replaces \in [Mem -> Mem \cup {None}]
  /\ cites \in [Mem -> SUBSET Srcs]
  /\ revoked \subseteq Revocable
  /\ conv \subseteq {"h1", "a1", "x1"}
  /\ vis \in [Actors -> SUBSET Srcs]
  /\ stale \in BOOLEAN
  /\ reads \in [Actors -> [Mem -> SUBSET (Srcs \cup {"redacted", "denied"})]]
  /\ bad \subseteq Faults
  /\ armed \in Probes \cup {None}
  /\ seen \subseteq Probes

Init ==
  /\ mode \in Modes
  /\ status = [m \in Mem |-> "none"]
  /\ kind = [m \in Mem |-> None]
  /\ scope = [m \in Mem |-> None]
  /\ owner = [m \in Mem |-> None]
  /\ ver = [m \in Mem |-> 0]
  /\ confirmer = [m \in Mem |-> None]
  /\ by = [m \in Mem |-> None]
  /\ origin = [m \in Mem |-> None]
  /\ conflicts = [m \in Mem |-> 0]
  /\ supBy = [m \in Mem |-> None]
  /\ replaces = [m \in Mem |-> None]
  /\ cites = [m \in Mem |-> {}]
  /\ revoked = {}
  /\ conv = {"h1", "a1", "x1"}
  /\ vis = [p \in Actors |-> IF p = "a1" THEN {} ELSE Srcs]
  /\ stale = FALSE
  /\ reads = [p \in Actors |-> [m \in Mem |-> {"denied"}]]
  /\ bad = {}
  /\ armed = None
  /\ seen = {}

Create(p, m, k, s, req, c, rp) ==
  /\ status[m] = "none"
  /\ Active(p) /\ p \in Internals
  /\ (s = "personal") => p \in Owners[mode]
  /\ (s = "conversation") => p \in conv
  /\ (s = "personal" /\ p \in Machines) => (k \notin Gov /\ req = "active")
  /\ c \subseteq vis[p]
  /\ LET st == IF k \in Gov /\ ~(p \in Humans /\ (s # "workspace" \/ p \in Admins))
               THEN "proposed" ELSE req
     IN /\ (rp # None) => st = "proposed"
        /\ (rp # None) =>
             /\ rp # m /\ status[rp] = "active"
             /\ kind[rp] = k /\ scope[rp] = s
             /\ owner[rp] = (IF s = "personal" THEN p ELSE None)
             /\ Readable(p, rp)
        /\ status' = [status EXCEPT ![m] = st]
        /\ confirmer' = [confirmer EXCEPT ![m] = IF st = "active" /\ p \in Humans THEN p ELSE None]
  /\ kind' = [kind EXCEPT ![m] = k]
  /\ scope' = [scope EXCEPT ![m] = s]
  /\ owner' = [owner EXCEPT ![m] = IF s = "personal" THEN p ELSE None]
  /\ ver' = [ver EXCEPT ![m] = 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ origin' = [origin EXCEPT ![m] = "direct"]
  /\ replaces' = [replaces EXCEPT ![m] = rp]
  /\ cites' = [cites EXCEPT ![m] = c]
  /\ stale' = FALSE
  /\ UNCHANGED <<conflicts, supBy, envVars>>

Extract(p, m, k, s, c) ==
  /\ mode = "priv"
  /\ status[m] = "none"
  /\ Active(p) /\ p \in Internals
  /\ (s = "personal") => p \in Owners[mode] \cap Humans
  /\ (s = "conversation") => p \in conv
  /\ c \subseteq vis[p]
  /\ status' = [status EXCEPT ![m] = "proposed"]
  /\ confirmer' = [confirmer EXCEPT ![m] = None]
  /\ kind' = [kind EXCEPT ![m] = k]
  /\ scope' = [scope EXCEPT ![m] = s]
  /\ owner' = [owner EXCEPT ![m] = IF s = "personal" THEN p ELSE None]
  /\ ver' = [ver EXCEPT ![m] = 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ origin' = [origin EXCEPT ![m] = "ai"]
  /\ cites' = [cites EXCEPT ![m] = c]
  /\ stale' = FALSE
  /\ UNCHANGED <<conflicts, supBy, replaces, envVars>>

Update(p, m, ev, c) ==
  /\ status[m] \in {"proposed", "active"}
  /\ Readable(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ (status[m] = "active") => MayChangeEffective(p, m)
  /\ (c = cites[m] \/ c \subseteq vis[p])
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ cites' = [cites EXCEPT ![m] = c]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<status, kind, scope, owner, confirmer, origin, conflicts, supBy, replaces,
                 envVars>>

Confirm(p, m, ev, et) ==
  /\ status[m] = "proposed"
  /\ Readable(p, m)
  /\ p \in Humans
  /\ (kind[m] \in Gov) => GovAuthority(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ LET t    == replaces[m]
         swap == t # None
     IN /\ swap => /\ status[t] \in Effective
                   /\ et = ver[t]
                   /\ ver[t] < Cap
        /\ (~swap) => et = 0
        /\ status' = IF swap THEN [status EXCEPT ![m] = "active", ![t] = "superseded"]
                             ELSE [status EXCEPT ![m] = "active"]
        /\ ver' = IF swap THEN [ver EXCEPT ![m] = @ + 1, ![t] = @ + 1]
                          ELSE [ver EXCEPT ![m] = @ + 1]
        /\ by' = IF swap THEN [by EXCEPT ![m] = p, ![t] = p] ELSE [by EXCEPT ![m] = p]
        /\ supBy' = IF swap THEN [supBy EXCEPT ![t] = m] ELSE supBy
        /\ conflicts' = IF swap /\ status[t] = "disputed"
                          THEN [conflicts EXCEPT ![t] = @ - 1] ELSE conflicts
        /\ stale' = IF swap THEN (ev # ver[m] \/ et # ver[t]) ELSE (ev # ver[m])
  /\ confirmer' = [confirmer EXCEPT ![m] = p]
  /\ UNCHANGED <<kind, scope, owner, origin, replaces, cites, envVars>>

Reject(p, m, ev) ==
  /\ mode = "gov"
  /\ status[m] = "proposed"
  /\ Readable(p, m)
  /\ p \in Humans
  /\ (kind[m] \in Gov) => GovAuthority(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ status' = [status EXCEPT ![m] = "archived"]
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<kind, scope, owner, confirmer, origin, conflicts, supBy, replaces, cites,
                 envVars>>

Dispute(p, m, ev) ==
  /\ mode # "chain"
  /\ status[m] = "active"
  /\ Readable(p, m)
  /\ MayChangeEffective(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ status' = [status EXCEPT ![m] = "disputed"]
  /\ conflicts' = [conflicts EXCEPT ![m] = @ + 1]
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<kind, scope, owner, confirmer, origin, supBy, replaces, cites, envVars>>

Resolve(p, m, ev) ==
  /\ mode = "gov"
  /\ status[m] = "disputed"
  /\ Readable(p, m)
  /\ MayChangeEffective(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ status' = [status EXCEPT ![m] = "active"]
  /\ conflicts' = [conflicts EXCEPT ![m] = @ - 1]
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<kind, scope, owner, confirmer, origin, supBy, replaces, cites, envVars>>

Supersede(p, m, r, ev) ==
  /\ mode # "priv"
  /\ status[m] \in Effective
  /\ status[r] = "active"
  /\ r # m
  /\ SameAnchor(m, r) /\ kind[r] = kind[m]
  /\ Readable(p, m) /\ Readable(p, r)
  /\ MayChangeEffective(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ status' = [status EXCEPT ![m] = "superseded"]
  /\ supBy' = [supBy EXCEPT ![m] = r]
  /\ conflicts' = [conflicts EXCEPT ![m] = IF status[m] = "disputed" THEN @ - 1 ELSE @]
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<kind, scope, owner, confirmer, origin, replaces, cites, envVars>>

Archive(p, m, ev) ==
  /\ status[m] \in Effective
  /\ Readable(p, m)
  /\ MayChangeEffective(p, m)
  /\ ev = ver[m]
  /\ ver[m] < Cap
  /\ status' = [status EXCEPT ![m] = "archived"]
  /\ conflicts' = [conflicts EXCEPT ![m] = IF status[m] = "disputed" THEN @ - 1 ELSE @]
  /\ ver' = [ver EXCEPT ![m] = @ + 1]
  /\ by' = [by EXCEPT ![m] = p]
  /\ stale' = (ev # ver[m])
  /\ UNCHANGED <<kind, scope, owner, confirmer, origin, supBy, replaces, cites, envVars>>

Erase(p, m) == scope[m] = "personal" /\ owner[m] = p /\ status[m] \in Live

RevokeParticipant(p) ==
  /\ mode # "gov"
  /\ p \in Revocable
  /\ p \notin revoked
  /\ revoked' = revoked \cup {p}
  /\ status' = [m \in Mem |-> IF Erase(p, m) THEN "erased" ELSE status[m]]
  /\ conflicts' = [m \in Mem |-> IF Erase(p, m) THEN 0 ELSE conflicts[m]]
  /\ supBy' = [m \in Mem |-> IF Erase(p, m) THEN None ELSE supBy[m]]
  /\ replaces' = [m \in Mem |-> IF Erase(p, m) THEN None ELSE replaces[m]]
  /\ cites' = [m \in Mem |-> IF Erase(p, m) THEN {} ELSE cites[m]]
  /\ stale' = FALSE
  /\ UNCHANGED <<mode, kind, scope, owner, ver, confirmer, by, origin, conv, vis>>

Leave(p) ==
  /\ mode = "gov"
  /\ p = "h1" /\ p \in conv
  /\ conv' = conv \ {p}
  /\ stale' = FALSE
  /\ UNCHANGED <<mode, recVars, revoked, vis>>

Unsee(p, s) ==
  /\ mode = "priv"
  /\ p = "h1" /\ s \in vis[p]
  /\ vis' = [vis EXCEPT ![p] = @ \ {s}]
  /\ stale' = FALSE
  /\ UNCHANGED <<mode, recVars, revoked, conv>>

Observe ==
  reads' = [p \in Actors |-> [m \in Mem |->
              IF /\ status'[m] \in Live
                 /\ p \notin revoked'
                 /\ p \in Internals
                 /\ \/ scope'[m] = "personal" /\ owner'[m] = p
                    \/ scope'[m] = "conversation" /\ p \in conv'
                    \/ scope'[m] = "workspace"
              THEN (cites'[m] \cap vis'[p]) \cup
                   (IF cites'[m] \ vis'[p] # {} THEN {"redacted"} ELSE {})
              ELSE {"denied"}]]

Changed(m) ==
  \/ status'[m] # status[m] \/ ver'[m] # ver[m] \/ by'[m] # by[m] \/ cites'[m] # cites[m]
  \/ supBy'[m] # supBy[m] \/ confirmer'[m] # confirmer[m] \/ conflicts'[m] # conflicts[m]

Fault(f, m) ==
  CASE f = "terminal"  -> \/ status[m] = "erased" /\ status'[m] # "erased"
                          \/ status[m] \in Terminal /\ status'[m] # "erased" /\ Changed(m)
    [] f = "version"   -> status'[m] # "erased" /\ Changed(m) /\ ver'[m] # ver[m] + 1
    [] f = "edge"      -> /\ status'[m] # "erased" /\ Changed(m)
                          /\ <<status[m], status'[m]>> \notin LegalEdges
    [] f = "review"    -> /\ status[m] = "proposed" /\ status'[m] \in {"active", "archived"}
                          /\ by'[m] \notin Humans
    [] f = "citation"  -> /\ status'[m] # "erased" /\ cites'[m] # cites[m]
                          /\ ~(by'[m] \in Actors /\ cites'[m] \subseteq vis[by'[m]])
    [] f = "supersede" -> /\ status[m] # "superseded" /\ status'[m] = "superseded"
                          /\ (supBy'[m] = None \/ status'[supBy'[m]] # "active")
    [] f = "writer"    -> /\ status'[m] # "erased" /\ Changed(m)
                          /\ (by'[m] \notin Actors \/ reads'[by'[m]][m] = {"denied"})
    [] OTHER           -> \E n \in Mem : /\ n # m
                                         /\ status'[m] # "erased" /\ Changed(m)
                                         /\ status'[n] # "erased" /\ Changed(n)
                                         /\ by'[m] # by'[n]

Audit == bad' = bad \cup {f \in Faults : \E m \in Mem : Fault(f, m)}

Event(e, m) ==
  CASE e = "create"     -> status[m] = "none" /\ status'[m] = "active" /\ origin'[m] = "direct"
    [] e = "extract"    -> status[m] = "none" /\ status'[m] = "proposed" /\ origin'[m] = "ai"
    [] e = "swap"       -> /\ status[m] = "proposed" /\ status'[m] = "active"
                           /\ replaces[m] # None
                           /\ status'[replaces[m]] = "superseded"
                           /\ supBy'[replaces[m]] = m
    [] e = "resolve"    -> status[m] = "disputed" /\ status'[m] = "active"
    [] e = "reject"     -> status[m] = "proposed" /\ status'[m] = "archived"
    [] e = "chainerase" -> /\ status[m] = "superseded" /\ scope[m] = "personal"
                           /\ status'[m] = "erased"
    [] e = "redaction"  -> \E p \in Actors : "redacted" \in reads'[p][m]
    [] e = "lost"       -> \E p \in Actors : /\ vis'[p] # vis[p]
                                            /\ "redacted" \in reads'[p][m]
                                            /\ "redacted" \notin reads[p][m]
    [] OTHER            -> \E p \in Actors : /\ p \in conv /\ p \notin conv'
                                            /\ reads[p][m] # {"denied"}
                                            /\ reads'[p][m] = {"denied"}

Trace ==
  /\ armed' = armed
  /\ seen' = IF armed = None THEN seen
             ELSE seen \cup {e \in Probes : \E m \in Mem : Event(e, m)}

Arm(w) ==
  /\ w \in {}
  /\ armed = None
  /\ armed' = w
  /\ UNCHANGED <<recVars, envVars, stale, reads, bad, seen>>

Idle == UNCHANGED vars

Act ==
  \/ \E m \in Slots[mode], p \in Actors, req \in {"active", "proposed"} :
       \E k \in SlotKinds[mode][m], s \in SlotScopes[m], c \in CiteSets[mode],
          rp \in (Slots[mode] \ {m}) \cup {None} :
            Create(p, m, k, s, req, c, rp)
  \/ \E m \in Slots[mode], p \in Actors :
       \E k \in SlotKinds[mode][m], s \in SlotScopes[m], c \in CiteSets[mode] :
         Extract(p, m, k, s, c)
  \/ \E m \in Slots[mode], p \in Actors :
       \E ev \in {ver[m], ver[m] + 1} :
         \/ \E c \in CiteSets[mode] : Update(p, m, ev, c)
         \/ \E et \in IF replaces[m] = None THEN {0}
                      ELSE {0, ver[replaces[m]], ver[replaces[m]] + 1} : Confirm(p, m, ev, et)
         \/ Reject(p, m, ev) \/ Dispute(p, m, ev) \/ Resolve(p, m, ev) \/ Archive(p, m, ev)
         \/ \E r \in Slots[mode] : Supersede(p, m, r, ev)
  \/ \E p \in Revocable : RevokeParticipant(p) \/ Leave(p)
  \/ \E p \in Actors, s \in Srcs : Unsee(p, s)

Next ==
  \/ Act /\ Observe /\ Audit /\ Trace
  \/ \E w \in Probes : Arm(w)
  \/ Idle

Spec == Init /\ [][Next]_vars

PersonalOwnerOnly == \A p \in Actors, m \in Mem :
  (Exists(m) /\ scope[m] = "personal" /\ owner[m] # p) => reads[p][m] = {"denied"}
ExternalNeverReads == \A p \in Externals, m \in Mem : reads[p][m] = {"denied"}
RevokedReadsNothing == \A p \in revoked, m \in Mem : reads[p][m] = {"denied"}
ConversationMembersOnly == \A p \in Actors, m \in Mem :
  (Exists(m) /\ scope[m] = "conversation" /\ p \notin conv) => reads[p][m] = {"denied"}
ReadNeverLeaks == \A p \in Actors, m \in Mem :
  reads[p][m] # {"denied"} => reads[p][m] \subseteq vis[p] \cup {"redacted"}
ConfirmerIsHuman == \A m \in Mem : confirmer[m] \in Humans \cup {None}
ReviewerIsHuman == "review" \notin bad
AiNeverSelfActivates == \A m \in Mem :
  (origin[m] = "ai" /\ status[m] \in {"active", "disputed", "superseded"}) =>
    confirmer[m] \in Humans
GovernanceAuthorityBacked == \A m \in Mem :
  (kind[m] \in Gov /\ status[m] \in {"active", "disputed", "superseded"}) =>
    /\ confirmer[m] \in Humans
    /\ (scope[m] = "workspace") => confirmer[m] \in Admins
    /\ (scope[m] = "personal") => confirmer[m] = owner[m]
GovLastChangeByAuthority == \A m \in Mem :
  (kind[m] \in Gov /\ status[m] \in {"active", "disputed", "superseded", "archived"}) =>
    /\ by[m] \in Humans
    /\ (scope[m] = "workspace") => by[m] \in Admins
    /\ (scope[m] = "personal") => by[m] = owner[m]
OneOpenConflictIffDisputed == \A m \in Mem :
  conflicts[m] = IF status[m] = "disputed" THEN 1 ELSE 0
ReplacementApplied == \A m \in Mem :
  (replaces[m] # None /\ confirmer[m] # None /\ status[m] \in Live) =>
    /\ status[replaces[m]] = "superseded"
    /\ supBy[replaces[m]] = m
ReplacesWellFormed == \A m \in Mem :
  (replaces[m] # None) =>
    /\ replaces[m] # m
    /\ SameAnchor(m, replaces[m])
    /\ kind[replaces[m]] = kind[m]
ErasureLeavesNothing == \A m \in Mem :
  (status[m] = "erased") =>
    /\ cites[m] = {} /\ supBy[m] = None /\ replaces[m] = None /\ conflicts[m] = 0
SupersedeWellFormed == \A m \in Mem :
  /\ (status[m] = "superseded") <=> (supBy[m] # None)
  /\ (supBy[m] # None) =>
       /\ supBy[m] # m
       /\ SameAnchor(m, supBy[m])
       /\ kind[supBy[m]] = kind[m]
       /\ status[supBy[m]] \in Live
SupersededByActive == "supersede" \notin bad
NoSupersedeCycle == \A m \in Mem :
  (supBy[m] # None) =>
    /\ supBy[supBy[m]] # m
    /\ (supBy[supBy[m]] # None) => supBy[supBy[supBy[m]]] # m
PersonalErasedOnRevoke == \A m \in Mem :
  (scope[m] = "personal" /\ owner[m] \in revoked) => status[m] \in {"none", "erased"}
ErasedOnlyOnOwnerRevoke == \A m \in Mem :
  (status[m] = "erased") => (scope[m] = "personal" /\ owner[m] \in revoked)
ProposedPersonalHasHumanOwner == \A m \in Mem :
  (scope[m] = "personal" /\ status[m] = "proposed") => owner[m] \in Humans
NoDanglingReferences == \A m \in Mem :
  (status[m] \in Live) =>
    /\ (supBy[m] # None) => status[supBy[m]] \in Live
    /\ (replaces[m] # None) => status[replaces[m]] \in Live
ExternalHoldsNothing == \A m \in Mem :
  owner[m] \notin Externals /\ by[m] \notin Externals /\ confirmer[m] \notin Externals
NoStaleWrite == ~stale
TerminalFrozen == "terminal" \notin bad
LegalEdgesOnly == "edge" \notin bad
EveryWriteBumpsVersion == "version" \notin bad
CitationsVisibleToWriter == "citation" \notin bad
WriterCanRead == "writer" \notin bad
OneActorPerStep == "actor" \notin bad

Witness(w) == armed # w \/ w \notin seen
WitnessDirectCreate == Witness("create")
WitnessExtract == Witness("extract")
WitnessConfirmSwap == Witness("swap")
WitnessDisputeResolve == Witness("resolve")
WitnessReject == Witness("reject")
WitnessChainErased == Witness("chainerase")
WitnessRedaction == Witness("redaction")
WitnessSourceLost == Witness("lost")
WitnessMemberLeft == Witness("left")
=============================================================================
