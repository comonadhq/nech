---- MODULE OneInvitationLink ----
EXTENDS FiniteSets, Naturals

VARIABLES link, guest, joins, tokenIn, present, refusing, registered

vars == << link, guest, joins, tokenIn, present, refusing, registered >>

Formats == {"page", "manifest", "guide"}
Surfaces == {"toolManager", "document", "navigator"}

Earlier(s) ==
  CASE s = "toolManager" -> {}
    [] s = "document" -> {"toolManager"}
    [] s = "navigator" -> {"toolManager", "document"}

TypeOK ==
  /\ link \in {"live", "used", "stopped"}
  /\ guest \in {"none", "waiting", "in", "out"}
  /\ joins \in 0..1
  /\ tokenIn \subseteq Formats
  /\ present \subseteq Surfaces
  /\ refusing \subseteq present
  /\ registered \subseteq Surfaces

ReadNeverJoins == (guest = "none") <=> (joins = 0)

OnlyGuideHoldsToken == tokenIn \subseteq {"guide"}

OneSurface == Cardinality(registered) <= 1

Init ==
  /\ link = "live"
  /\ guest = "none"
  /\ joins = 0
  /\ tokenIn = {}
  /\ present \in SUBSET Surfaces
  /\ refusing \in SUBSET present
  /\ registered = {}

Read(f) ==
  /\ link = "live"
  /\ tokenIn' = IF f = "guide" THEN tokenIn \cup {f} ELSE tokenIn
  /\ guest' = guest
  /\ UNCHANGED << link, joins, present, refusing, registered >>

ReadLost(f) ==
  /\ link # "live"
  /\ UNCHANGED vars

Join ==
  /\ link = "live"
  /\ link' = "used"
  /\ guest' = "waiting"
  /\ joins' = joins + 1
  /\ UNCHANGED << tokenIn, present, refusing, registered >>

LetIn ==
  /\ guest = "waiting"
  /\ guest' = "in"
  /\ UNCHANGED << link, joins, tokenIn, present, refusing, registered >>

StopLink ==
  /\ link = "live"
  /\ link' = "stopped"
  /\ UNCHANGED << guest, joins, tokenIn, present, refusing, registered >>

StopGuest ==
  /\ guest \in {"waiting", "in"}
  /\ guest' = "out"
  /\ registered' = {}
  /\ UNCHANGED << link, joins, tokenIn, present, refusing >>

Register(s) ==
  /\ guest = "in"
  /\ s \in present \ refusing
  /\ (Earlier(s) \cap present) \subseteq refusing
  /\ registered' = registered \cup {s}
  /\ UNCHANGED << link, guest, joins, tokenIn, present, refusing >>

Next ==
  \/ \E f \in Formats : Read(f)
  \/ \E f \in Formats : ReadLost(f)
  \/ Join
  \/ LetIn
  \/ StopLink
  \/ StopGuest
  \/ \E s \in Surfaces : Register(s)

Spec == Init /\ [][Next]_vars
====
