---- MODULE LargeFileOnPage ----
EXTENDS Naturals

NewStarts == 2
LongestSends == 6
Ends == {"stored", "ended", "stopped"}

VARIABLES page, app, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, claim, sentAgain

vars == <<page, app, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, claim, sentAgain>>

Init ==
  /\ page = "here"
  /\ app = "asks"
  /\ isOpen = FALSE
  /\ hasArrived = FALSE
  /\ file = FALSE
  /\ sends = 0
  /\ breaks = 0
  /\ breaksHere = 0
  /\ wasAway = FALSE
  /\ claim = "none"
  /\ sentAgain = FALSE

IsLast == breaks > NewStarts \/ sends >= LongestSends

Say(end, words) ==
  /\ app' = end
  /\ claim' = words

SendBytes ==
  /\ app' = "sends"
  /\ isOpen' = TRUE
  /\ hasArrived' = FALSE
  /\ sends' = sends + 1
  /\ wasAway' = (page = "away")
  /\ sentAgain' = (sentAgain \/ file)
  /\ UNCHANGED <<page, file, breaks, breaksHere, claim>>

Ask ==
  /\ app = "asks"
  /\ page = "here" \/ sends = 0
  /\ IF file
     THEN /\ Say("stored", "there")
          /\ UNCHANGED <<page, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, sentAgain>>
     ELSE IF IsLast
     THEN /\ Say("ended", "not there")
          /\ isOpen' = FALSE
          /\ UNCHANGED <<page, hasArrived, file, sends, breaks, breaksHere, wasAway, sentAgain>>
     ELSE SendBytes

Arrive ==
  /\ app = "sends"
  /\ isOpen
  /\ ~hasArrived
  /\ hasArrived' = TRUE
  /\ UNCHANGED <<page, app, isOpen, file, sends, breaks, breaksHere, wasAway, claim, sentAgain>>

Store ==
  /\ isOpen
  /\ hasArrived
  /\ file' = TRUE
  /\ isOpen' = FALSE
  /\ UNCHANGED <<page, app, hasArrived, sends, breaks, breaksHere, wasAway, claim, sentAgain>>

Answer ==
  /\ app = "sends"
  /\ file
  /\ Say("stored", "there")
  /\ UNCHANGED <<page, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, sentAgain>>

Break ==
  /\ app = "sends"
  /\ app' = "asks"
  /\ breaks' = IF wasAway THEN breaks ELSE breaks + 1
  /\ breaksHere' = IF wasAway THEN breaksHere ELSE breaksHere + 1
  /\ UNCHANGED <<page, isOpen, hasArrived, file, sends, wasAway, claim, sentAgain>>

Leave ==
  /\ page = "here"
  /\ app \notin Ends
  /\ page' = "away"
  /\ wasAway' = (wasAway \/ app = "sends")
  /\ UNCHANGED <<app, isOpen, hasArrived, file, sends, breaks, breaksHere, claim, sentAgain>>

Return ==
  /\ page = "away"
  /\ page' = "here"
  /\ UNCHANGED <<app, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, claim, sentAgain>>

Stop ==
  /\ app \in {"asks", "sends"}
  /\ IF file THEN Say("stored", "there") ELSE Say("stopped", "not there")
  /\ isOpen' = FALSE
  /\ UNCHANGED <<page, hasArrived, file, sends, breaks, breaksHere, wasAway, sentAgain>>

StopWithNoAnswer ==
  /\ app \in {"asks", "sends"}
  /\ Say("stopped", "unknown")
  /\ UNCHANGED <<page, isOpen, hasArrived, file, sends, breaks, breaksHere, wasAway, sentAgain>>

Rest ==
  /\ app \in Ends
  /\ UNCHANGED vars

Next ==
  \/ Ask
  \/ Arrive
  \/ Store
  \/ Answer
  \/ Break
  \/ Leave
  \/ Return
  \/ Stop
  \/ StopWithNoAnswer
  \/ Rest

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ SF_vars(Ask)
  /\ WF_vars(Break)
  /\ WF_vars(Return)

TypeOK ==
  /\ page \in {"here", "away"}
  /\ app \in {"asks", "sends"} \cup Ends
  /\ isOpen \in BOOLEAN
  /\ hasArrived \in BOOLEAN
  /\ file \in BOOLEAN
  /\ sends \in 0..(LongestSends + 1)
  /\ breaks \in 0..(LongestSends + 1)
  /\ breaksHere \in 0..(LongestSends + 1)
  /\ wasAway \in BOOLEAN
  /\ claim \in {"none", "there", "not there", "unknown"}
  /\ sentAgain \in BOOLEAN

TheWordsAreTrue ==
  /\ claim = "there" => file
  /\ claim = "not there" => ~file /\ ~isOpen

AStoredFileGoesOutOnce == ~sentAgain

AnAbsenceCostsNoTry == breaks = breaksHere

TheSendsHaveAnEnd == sends <= LongestSends

EachUploadEnds == <>(app \in Ends)
====
