---- MODULE RepositorySkills ----
CONSTANTS Skills, Files

VARIABLES files, skills, named, listed, source, main
vars == <<files, skills, named, listed, source, main>>

Sources == {"link", "copy"}
Trees == [files : SUBSET Files, skills : SUBSET Skills,
          named : [Skills -> SUBSET Files], listed : SUBSET Skills,
          source : Sources]
Branch == [files |-> files, skills |-> skills, named |-> named,
           listed |-> listed, source |-> source]

Init ==
    /\ files = Files
    /\ skills = {}
    /\ named = [s \in Skills |-> {}]
    /\ listed = {}
    /\ source = "link"
    /\ main = Branch

WriteSkill(s) ==
    /\ s \notin skills
    /\ skills' = skills \cup {s}
    /\ UNCHANGED <<files, named, listed, source, main>>

NameFile(s, f) ==
    /\ s \in skills
    /\ named' = [named EXCEPT ![s] = @ \cup {f}]
    /\ UNCHANGED <<files, skills, listed, source, main>>

ListSkill(s) ==
    /\ listed' = listed \cup {s}
    /\ UNCHANGED <<files, skills, named, source, main>>

MoveFile(f) ==
    /\ files' = IF f \in files THEN files \ {f} ELSE files \cup {f}
    /\ UNCHANGED <<skills, named, listed, source, main>>

ChangeSource ==
    /\ source' \in Sources
    /\ UNCHANGED <<files, skills, named, listed, main>>

MergeBranch ==
    /\ \A s \in skills : named[s] \subseteq files
    /\ listed = skills
    /\ source = "link"
    /\ main' = Branch
    /\ UNCHANGED <<files, skills, named, listed, source>>

Next ==
    \/ \E s \in Skills : WriteSkill(s) \/ ListSkill(s)
    \/ \E s \in Skills, f \in Files : NameFile(s, f)
    \/ \E f \in Files : MoveFile(f)
    \/ ChangeSource
    \/ MergeBranch
Spec == Init /\ [][Next]_vars

TypeOK == main \in Trees /\ Branch \in Trees
SkillsNameRealFiles ==
    \A s \in main.skills : main.named[s] \subseteq main.files
EachSkillHasOneRow == main.listed = main.skills
EachToolReadsOneSource == main.source = "link"
====
