---- MODULE LibraryUpload ----
EXTENDS FiniteSets, Naturals

LongestPresses == 4

VARIABLES form, choice, key, presses, coming, files, named, doubted, claim

vars == <<form, choice, key, presses, coming, files, named, doubted, claim>>

This == <<choice, key>>

Init ==
  /\ form = "open"
  /\ choice = 0
  /\ key = 0
  /\ presses = 0
  /\ coming = {}
  /\ files = {}
  /\ named = {}
  /\ doubted = {}
  /\ claim = "none"

Press ==
  /\ form = "open"
  /\ presses < LongestPresses
  /\ form' = "running"
  /\ choice' = choice + 1
  /\ key' = presses + 1
  /\ presses' = presses + 1
  /\ coming' = coming \cup {<<choice', key'>>}
  /\ claim' = "none"
  /\ UNCHANGED <<files, named, doubted>>

TryAgain ==
  /\ form = "unknown"
  /\ presses < LongestPresses
  /\ form' = "running"
  /\ key' = key
  /\ presses' = presses + 1
  /\ coming' = coming \cup {<<choice, key'>>}
  /\ claim' = "none"
  /\ UNCHANGED <<choice, files, named, doubted>>

Store ==
  \E one \in coming :
    /\ coming' = coming \ {one}
    /\ files' = files \cup {one}
    /\ UNCHANGED <<form, choice, key, presses, named, doubted, claim>>

Vanish ==
  \E one \in coming :
    /\ coming' = coming \ {one}
    /\ UNCHANGED <<form, choice, key, presses, files, named, doubted, claim>>

NameTheFile ==
  /\ form' = "open"
  /\ named' = named \cup {This}
  /\ claim' = "there"

Answer ==
  /\ form = "running"
  /\ This \in files
  /\ NameTheFile
  /\ UNCHANGED <<choice, key, presses, coming, files, doubted>>

Refuse ==
  /\ form = "running"
  /\ This \notin files \cup coming
  /\ form' = "open"
  /\ claim' = "not there"
  /\ UNCHANGED <<choice, key, presses, coming, files, named, doubted>>

Stop ==
  /\ form = "running"
  /\ IF This \in files
     THEN /\ NameTheFile
          /\ UNCHANGED coming
     ELSE /\ form' = "open"
          /\ claim' = "not there"
          /\ coming' = coming \ {This}
          /\ UNCHANGED named
  /\ UNCHANGED <<choice, key, presses, files, doubted>>

StopWithNoAnswer ==
  /\ form = "running"
  /\ IF This \in doubted
     THEN /\ form' = "unknown"
          /\ claim' = "unknown"
     ELSE /\ This \notin files \cup coming
          /\ form' = "open"
          /\ claim' = "not there"
  /\ UNCHANGED <<choice, key, presses, coming, files, named, doubted>>

LoseTheAnswer ==
  /\ form = "running"
  /\ form' = "unknown"
  /\ claim' = "unknown"
  /\ doubted' = doubted \cup {This}
  /\ UNCHANGED <<choice, key, presses, coming, files, named>>

Remove ==
  /\ form = "unknown"
  /\ form' = "open"
  /\ claim' = "none"
  /\ UNCHANGED <<choice, key, presses, coming, files, named, doubted>>

Rest ==
  /\ form # "running"
  /\ UNCHANGED vars

Next ==
  \/ Press
  \/ TryAgain
  \/ Store
  \/ Vanish
  \/ Answer
  \/ Refuse
  \/ Stop
  \/ StopWithNoAnswer
  \/ LoseTheAnswer
  \/ Remove
  \/ Rest

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Store \/ Vanish)
  /\ WF_vars(Answer \/ Refuse \/ LoseTheAnswer)

Tries == (0..LongestPresses) \X (0..LongestPresses)

TypeOK ==
  /\ form \in {"open", "running", "unknown"}
  /\ choice \in 0..LongestPresses
  /\ key \in 0..LongestPresses
  /\ presses \in 0..LongestPresses
  /\ coming \subseteq Tries
  /\ files \subseteq Tries
  /\ named \subseteq files
  /\ doubted \subseteq Tries
  /\ claim \in {"none", "there", "not there", "unknown"}

OneChoiceMakesOneFile ==
  \A one, other \in files : one[1] = other[1] => one = other

TheWordsAreTrue ==
  /\ claim = "there" => This \in files
  /\ claim = "not there" => This \notin files \cup coming

NoFileArrivesWithoutAWord ==
  \A one \in files : one \in named \cup doubted \/ (one = This /\ form = "running")

EachFormGetsFree ==
  [](form = "running" => <>(form # "running"))
====
