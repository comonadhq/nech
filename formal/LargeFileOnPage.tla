---- MODULE LargeFileOnPage ----
EXTENDS Naturals

NewStarts == 2
LongestSends == 6
LongestLostStarts == 2
Ends == {"stored", "ended", "stopped"}

VARIABLES page, app, isMember, isOpen, hasArrived, file, sends, breaks, lost, wasAway, canBeThere, claim, sentAgain, leftSince, breaksHere, lostHere

code == <<app, sends, breaks, lost, wasAway, canBeThere, claim>>
server == <<isMember, isOpen, hasArrived, file>>
seen == <<sentAgain, leftSince, breaksHere, lostHere>>
vars == <<page, app, isMember, isOpen, hasArrived, file, sends, breaks, lost, wasAway, canBeThere, claim, sentAgain, leftSince, breaksHere, lostHere>>

Init ==
  /\ page = "here"
  /\ app = "waits"
  /\ isMember = TRUE
  /\ isOpen = FALSE
  /\ hasArrived = FALSE
  /\ file = FALSE
  /\ sends = 0
  /\ breaks = 0
  /\ lost = 0
  /\ wasAway = FALSE
  /\ canBeThere = FALSE
  /\ claim = "none"
  /\ sentAgain = FALSE
  /\ leftSince = FALSE
  /\ breaksHere = 0
  /\ lostHere = 0

IsLast == breaks > NewStarts \/ sends >= LongestSends

End(end, words) ==
  /\ app' = end
  /\ claim' = words
  /\ UNCHANGED <<sends, breaks, lost, wasAway, canBeThere>>

WhatTheAppKnows == IF canBeThere THEN "unknown" ELSE "not there"

SendBytes ==
  /\ app' = "sends"
  /\ isOpen' = TRUE
  /\ hasArrived' = FALSE
  /\ sends' = sends + 1
  /\ lost' = 0
  /\ wasAway' = (page = "away")
  /\ canBeThere' = FALSE
  /\ sentAgain' = (sentAgain \/ file)
  /\ leftSince' = (page = "away")
  /\ lostHere' = 0
  /\ UNCHANGED <<page, isMember, file, breaks, claim, breaksHere>>

BeginToAsk ==
  /\ app = "waits"
  /\ page = "here" \/ sends = 0
  /\ app' = "asks"
  /\ UNCHANGED <<page, sends, breaks, lost, wasAway, canBeThere, claim, server, seen>>

Ask ==
  /\ app = "asks"
  /\ IF ~isMember
     THEN /\ End("ended", WhatTheAppKnows)
          /\ UNCHANGED <<page, server, seen>>
     ELSE IF file
     THEN /\ End("stored", "there")
          /\ UNCHANGED <<page, server, seen>>
     ELSE IF IsLast
     THEN /\ End("ended", "not there")
          /\ isOpen' = FALSE
          /\ UNCHANGED <<page, isMember, hasArrived, file, seen>>
     ELSE SendBytes

AskWithNoAnswer ==
  /\ app = "asks"
  /\ sends > 0
  /\ IF lost >= LongestLostStarts
     THEN End("ended", WhatTheAppKnows)
     ELSE /\ lost' = lost + 1
          /\ app' = "waits"
          /\ UNCHANGED <<sends, breaks, wasAway, canBeThere, claim>>
  /\ lostHere' = lostHere + 1
  /\ UNCHANGED <<page, server, sentAgain, leftSince, breaksHere>>

LastByteLeaves ==
  /\ app = "sends"
  /\ canBeThere' = TRUE
  /\ UNCHANGED <<page, app, sends, breaks, lost, wasAway, claim, server, seen>>

Arrive ==
  /\ app = "sends"
  /\ canBeThere
  /\ isOpen
  /\ hasArrived' = TRUE
  /\ UNCHANGED <<page, code, isMember, isOpen, file, seen>>

Store ==
  /\ isOpen
  /\ hasArrived
  /\ file' = TRUE
  /\ isOpen' = FALSE
  /\ UNCHANGED <<page, code, isMember, hasArrived, seen>>

Answer ==
  /\ app = "sends"
  /\ file
  /\ End("stored", "there")
  /\ UNCHANGED <<page, server, seen>>

Break ==
  /\ app = "sends"
  /\ app' = "waits"
  /\ breaks' = IF wasAway THEN breaks ELSE breaks + 1
  /\ breaksHere' = IF leftSince THEN breaksHere ELSE breaksHere + 1
  /\ UNCHANGED <<page, sends, lost, wasAway, canBeThere, claim, server, sentAgain, leftSince, lostHere>>

Leave ==
  /\ page = "here"
  /\ app \notin Ends
  /\ page' = "away"
  /\ wasAway' = (wasAway \/ app = "sends")
  /\ lost' = 0
  /\ leftSince' = TRUE
  /\ lostHere' = 0
  /\ UNCHANGED <<app, sends, breaks, canBeThere, claim, server, sentAgain, breaksHere>>

Return ==
  /\ page = "away"
  /\ page' = "here"
  /\ lost' = 0
  /\ lostHere' = 0
  /\ UNCHANGED <<app, sends, breaks, wasAway, canBeThere, claim, server, sentAgain, leftSince, breaksHere>>

LoseChat ==
  /\ isMember
  /\ isMember' = FALSE
  /\ UNCHANGED <<page, code, isOpen, hasArrived, file, seen>>

Stop ==
  /\ app \in {"waits", "asks", "sends"}
  /\ IF ~isMember
     THEN End("stopped", WhatTheAppKnows)
     ELSE IF file THEN End("stored", "there") ELSE End("stopped", "not there")
  /\ isOpen' = FALSE
  /\ UNCHANGED <<page, isMember, hasArrived, file, seen>>

StopWithNoAnswer ==
  /\ app \in {"waits", "asks", "sends"}
  /\ End("stopped", WhatTheAppKnows)
  /\ UNCHANGED <<page, server, seen>>

LookAgain ==
  /\ claim = "unknown"
  /\ isMember
  /\ claim' = IF file THEN "there" ELSE "not there"
  /\ isOpen' = FALSE
  /\ UNCHANGED <<page, app, isMember, sends, breaks, lost, wasAway, canBeThere, hasArrived, file, seen>>

Rest ==
  /\ app \in Ends
  /\ UNCHANGED vars

Next ==
  \/ BeginToAsk
  \/ Ask
  \/ AskWithNoAnswer
  \/ LastByteLeaves
  \/ Arrive
  \/ Store
  \/ Answer
  \/ Break
  \/ Leave
  \/ Return
  \/ LoseChat
  \/ Stop
  \/ StopWithNoAnswer
  \/ LookAgain
  \/ Rest

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ SF_vars(BeginToAsk)
  /\ WF_vars(Ask \/ AskWithNoAnswer)
  /\ WF_vars(Break)
  /\ WF_vars(Return)

TypeOK ==
  /\ page \in {"here", "away"}
  /\ app \in {"waits", "asks", "sends"} \cup Ends
  /\ isMember \in BOOLEAN
  /\ isOpen \in BOOLEAN
  /\ hasArrived \in BOOLEAN
  /\ file \in BOOLEAN
  /\ sends \in 0..(LongestSends + 1)
  /\ breaks \in 0..(LongestSends + LongestLostStarts)
  /\ lost \in 0..LongestLostStarts
  /\ wasAway \in BOOLEAN
  /\ canBeThere \in BOOLEAN
  /\ claim \in {"none", "there", "not there", "unknown"}
  /\ sentAgain \in BOOLEAN
  /\ leftSince \in BOOLEAN
  /\ breaksHere \in 0..(LongestSends + 1)
  /\ lostHere \in 0..(LongestLostStarts + 1)

NoFileCanCome == ~file /\ ~(isOpen /\ hasArrived)

TheWordsAreTrue ==
  /\ claim = "there" => file
  /\ claim = "not there" => NoFileCanCome

AStoredFileGoesOutOnce == ~sentAgain

AnAbsenceCostsNoTry ==
  /\ breaks = breaksHere
  /\ lost <= lostHere

TheSendsHaveAnEnd == sends <= LongestSends

EachUploadEndsWhenThePersonStays ==
  <>[](page = "here") => <>(app \in Ends)
====
