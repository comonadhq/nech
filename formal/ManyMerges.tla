---- MODULE ManyMerges ----
EXTENDS FiniteSets

CONSTANT Branches

VARIABLES named, green, merged, closed, kept, has

vars == <<named, green, merged, closed, kept, has>>

TypeOK ==
  /\ named \subseteq Branches
  /\ green \subseteq Branches
  /\ merged \subseteq Branches
  /\ closed \subseteq Branches
  /\ kept \subseteq Branches
  /\ has \in [Branches -> SUBSET Branches]

Init ==
  /\ named = {}
  /\ green = {}
  /\ merged = {}
  /\ closed = {}
  /\ kept = {}
  /\ has = [b \in Branches |-> {}]

Open == Branches \ merged

NameTheChange(b) ==
  /\ b \in Open
  /\ named' = named \cup {b}
  /\ green' = green \ {b}
  /\ UNCHANGED <<merged, closed, kept, has>>

TakeMain(b) ==
  /\ b \in Open
  /\ has' = [has EXCEPT ![b] = @ \cup kept]
  /\ green' = green \ {b}
  /\ UNCHANGED <<named, merged, closed, kept>>

LoseARecord(b) ==
  /\ b \in Open
  /\ \E record \in has[b] : has' = [has EXCEPT ![b] = @ \ {record}]
  /\ green' = green \ {b}
  /\ UNCHANGED <<named, merged, closed, kept>>

RunTheTests(b) ==
  /\ b \in Open
  /\ b \in named
  /\ closed \subseteq has[b]
  /\ green' = green \cup {b}
  /\ UNCHANGED <<named, merged, closed, kept, has>>

MergeBranch(b) ==
  /\ b \in green
  /\ merged' = merged \cup {b}
  /\ kept' = has[b] \cup {b}
  /\ closed' = closed \cup {b}
  /\ green' = {}
  /\ UNCHANGED <<named, has>>

AllAreMerged ==
  /\ merged = Branches
  /\ UNCHANGED vars

Next ==
  \/ AllAreMerged
  \/ \E b \in Branches :
       \/ NameTheChange(b)
       \/ TakeMain(b)
       \/ LoseARecord(b)
       \/ RunTheTests(b)
       \/ MergeBranch(b)

Spec == Init /\ [][Next]_vars

EachMergeHasItsEntry == merged \subseteq named

AClosedRecordStays == closed \subseteq kept
====
