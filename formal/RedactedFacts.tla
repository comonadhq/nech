---- MODULE RedactedFacts ----
VARIABLES source, standsOn, named, text, hasOwnWords, note, isLive, handoff, zip

vars == <<source, standsOn, named, text, hasOwnWords, note, isLive, handoff, zip>>

Sources == {1, 2}

Init ==
  /\ source = [i \in Sources |-> "there"]
  /\ standsOn = {1}
  /\ named = {1}
  /\ text = "there"
  /\ hasOwnWords = FALSE
  /\ note = "none"
  /\ isLive = TRUE
  /\ handoff = "there"
  /\ zip = "title"

NoSource(on, state) == \A i \in on: state[i] # "there"

LosesItsText(on, ever, state) ==
  /\ NoSource(on, state)
  /\ \E i \in ever: state[i] = "redacted"

Settle(on, ever, state) ==
  LET loses == LosesItsText(on, ever, state) IN
  /\ text' = IF loses THEN "empty" ELSE text
  /\ note' = IF loses /\ note = "there" THEN "empty" ELSE note
  /\ isLive' = (isLive /\ ~loses /\ (on = {} \/ ~NoSource(on, state)))

DeleteSource(i) ==
  /\ source[i] = "there"
  /\ source' = [source EXCEPT ![i] = "deleted"]
  /\ Settle(standsOn, named, source')
  /\ UNCHANGED <<standsOn, named, hasOwnWords, handoff, zip>>

RedactSource(i) ==
  /\ source[i] = "there"
  /\ source' = [source EXCEPT ![i] = "redacted"]
  /\ Settle(standsOn, named, source')
  /\ UNCHANGED <<standsOn, named, hasOwnWords, handoff, zip>>

ChangeSources(chosen) ==
  /\ text = "there"
  /\ \A i \in chosen: source[i] = "there"
  /\ standsOn' = chosen
  /\ named' = named \cup chosen
  /\ Settle(chosen, named', source)
  /\ UNCHANGED <<source, hasOwnWords, handoff, zip>>

WriteOwnWords ==
  /\ text = "there"
  /\ hasOwnWords' = TRUE
  /\ UNCHANGED <<source, standsOn, named, text, note, isLive, handoff, zip>>

WriteNoteInOtherFact ==
  /\ text = "there"
  /\ note = "none"
  /\ note' = "there"
  /\ UNCHANGED <<source, standsOn, named, text, hasOwnWords, isLive, handoff, zip>>

RedactHandoff ==
  /\ handoff = "there"
  /\ handoff' = "redacted"
  /\ zip' = "plain"
  /\ UNCHANGED <<source, standsOn, named, text, hasOwnWords, note, isLive>>

ReadFact == UNCHANGED vars

Next ==
  \/ \E i \in Sources: DeleteSource(i) \/ RedactSource(i)
  \/ \E chosen \in SUBSET Sources: ChangeSources(chosen)
  \/ WriteOwnWords \/ WriteNoteInOtherFact \/ RedactHandoff \/ ReadFact

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ source \in [Sources -> {"there", "deleted", "redacted"}]
  /\ standsOn \subseteq named
  /\ named \subseteq Sources
  /\ text \in {"there", "empty"}
  /\ hasOwnWords \in BOOLEAN
  /\ note \in {"none", "there", "empty"}
  /\ isLive \in BOOLEAN
  /\ handoff \in {"there", "redacted"}
  /\ zip \in {"title", "plain"}

NoTextWithoutASource == LosesItsText(standsOn, named, source) => text = "empty"

AGoodSourceKeepsTheText == text = "empty" => LosesItsText(standsOn, named, source)

NoNoteStays == text = "empty" => note # "there"

AnEmptyFactHasEnded == text = "empty" => ~isLive

TheFileNameIsPlain == handoff = "redacted" => zip = "plain"
====
