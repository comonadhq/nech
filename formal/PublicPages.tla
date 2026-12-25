---- MODULE PublicPages ----
EXTENDS Naturals, Sequences

CONSTANTS Kept, Added, Nowhere, Missing

VARIABLES part, live, turns,
          cache, asked,
          presses, reading, shown, clipboard, finished, timers,
          runs, order, busy, known, doubtful, attempt

site == <<part, live, turns>>
formats == <<cache, asked>>
copying == <<presses, reading, shown, clipboard, finished, timers>>
announcing == <<runs, order, busy, known, doubtful, attempt>>
vars == <<site, formats, copying, announcing>>

Pages == {Kept, Added}
Words == {"first", "second"}
Versions == {words \in [Pages -> Words \cup {Missing}] :
              words[Kept] # Missing /\ words[Added] # "second"}
NoPages == [page \in Pages |-> Missing]

Formats == {"html", "markdown"}
Places == Pages \cup {Nowhere}
Answers == [format : Formats, words : Words \cup {Missing}]
NoAnswer == [format |-> "none", words |-> Missing]
EmptyCache == [target \in Formats \X Places |-> NoAnswer]
NoRequest == [client |-> "none", address |-> "none", page |-> Nowhere, answer |-> NoAnswer]

Kinds == {"markdown", "prompt"}
InFlight == {"reading", "read"}
Newest == Len(presses)
EarlierText == [kind |-> "none", words |-> Missing]

NoAttempt == [run |-> 0, sent |-> {}, before |-> NoPages, now |-> NoPages, repeats |-> TRUE]

WordsAt(place) == IF place = Nowhere THEN Missing ELSE live[place]

Init ==
  /\ part \in {"formats", "copy", "announce"}
  /\ live \in Versions
  /\ turns = 0
  /\ cache = EmptyCache
  /\ asked = NoRequest
  /\ presses = <<>>
  /\ reading = "none"
  /\ shown = "quiet"
  /\ clipboard = EarlierText
  /\ finished = 0
  /\ timers = {}
  /\ runs = <<>>
  /\ order = <<>>
  /\ busy = FALSE
  /\ known = NoPages
  /\ doubtful = {}
  /\ attempt = NoAttempt

Deploy(words) ==
  /\ turns < IF part = "announce" THEN 4 ELSE 2
  /\ ~busy
  /\ turns' = turns + 1
  /\ live' = words
  /\ cache' = EmptyCache
  /\ asked' = NoRequest
  /\ IF part = "announce"
     THEN /\ runs' = Append(runs, [words |-> words, announced |-> FALSE])
          /\ order' = Append(order, Len(runs) + 1)
          /\ busy' = TRUE
     ELSE UNCHANGED <<runs, order, busy>>
  /\ attempt' = NoAttempt
  /\ UNCHANGED <<part, copying, known, doubtful>>

Ask(client, address, page) ==
  /\ part = "formats"
  /\ LET format == IF client = "agent" \/ address = "copy" THEN "markdown" ELSE "html"
         place == IF address = "internal" THEN Nowhere ELSE page
         target == <<format, place>>
         fresh == [format |-> format, words |-> WordsAt(place)]
         answer == IF cache[target] = NoAnswer THEN fresh ELSE cache[target]
     IN
     /\ cache' = [cache EXCEPT ![target] = answer]
     /\ asked' = [client |-> client, address |-> address, page |-> page, answer |-> answer]
  /\ UNCHANGED <<site, copying, announcing>>

Press(kind) ==
  /\ part = "copy"
  /\ Newest < 3
  /\ reading # kind
  /\ presses' = Append(presses, [kind |-> kind, state |-> "reading", words |-> Missing])
  /\ reading' = kind
  /\ shown' = "quiet"
  /\ UNCHANGED <<site, formats, clipboard, finished, timers, announcing>>

ReadPage(press) ==
  /\ presses[press].state = "reading"
  /\ presses' = [presses EXCEPT ![press].state = "read", ![press].words = live[Kept]]
  /\ UNCHANGED <<site, formats, reading, shown, clipboard, finished, timers, announcing>>

FinishCopy(press) ==
  /\ presses[press].state = "read"
  /\ presses' = [presses EXCEPT ![press].state = "copied"]
  /\ clipboard' = [kind |-> presses[press].kind, words |-> presses[press].words]
  /\ finished' = press
  /\ IF press = Newest
     THEN /\ reading' = "none"
          /\ shown' = "copied"
          /\ timers' = timers \cup {press}
     ELSE UNCHANGED <<reading, shown, timers>>
  /\ UNCHANGED <<site, formats, announcing>>

FailCopy(press) ==
  /\ presses[press].state \in InFlight
  /\ presses' = [presses EXCEPT ![press].state = "failed"]
  /\ clipboard' = clipboard
  /\ IF press = Newest
     THEN /\ reading' = "none"
          /\ shown' = "failed"
     ELSE UNCHANGED <<reading, shown>>
  /\ UNCHANGED <<site, formats, finished, timers, announcing>>

ShowSlow(press) ==
  /\ presses[press].state \in InFlight
  /\ shown' = IF press = Newest THEN "reading" ELSE shown
  /\ UNCHANGED <<site, formats, presses, reading, clipboard, finished, timers, announcing>>

HideCopied(press) ==
  /\ press \in timers
  /\ timers' = timers \ {press}
  /\ shown' = IF press = Newest THEN "quiet" ELSE shown
  /\ UNCHANGED <<site, formats, presses, reading, clipboard, finished, announcing>>

LastList(earlier) ==
  LET start == IF Len(earlier) > 2 THEN Len(earlier) - 1 ELSE 1
      places == {place \in start..Len(earlier) : runs[earlier[place]].announced}
      newest == CHOOSE place \in places : \A other \in places : other <= place
  IN IF places = {} THEN NoPages ELSE runs[earlier[newest]].words

RunAgain(run) ==
  /\ turns < 4
  /\ ~busy
  /\ turns' = turns + 1
  /\ live' = runs[run].words
  /\ runs' = [runs EXCEPT ![run].announced = FALSE]
  /\ LET others == SelectSeq(order, LAMBDA other : other # run) IN
     /\ order' = Append(others, run)
     /\ doubtful' = IF runs[run].announced
                    THEN doubtful \cup {page \in Pages : known[page] # LastList(others)[page]}
                    ELSE doubtful
  /\ busy' = TRUE
  /\ attempt' = IF attempt.run = run THEN attempt ELSE NoAttempt
  /\ UNCHANGED <<part, formats, copying, known>>

Announce(outcome) ==
  /\ busy
  /\ busy' = FALSE
  /\ IF outcome = "unread"
     THEN UNCHANGED <<runs, known, doubtful, attempt>>
     ELSE LET run == order[Len(order)]
              before == LastList(SubSeq(order, 1, Len(order) - 1))
              sent == {page \in Pages : before[page] # live[page]}
              taken == sent # {} /\ outcome \in {"taken", "silent"}
              counts == sent = {} \/ outcome = "taken"
          IN
          /\ runs' = [runs EXCEPT ![run].announced = counts]
          /\ known' = [page \in Pages |-> IF taken /\ page \in sent THEN live[page] ELSE known[page]]
          /\ doubtful' = IF taken /\ outcome = "silent" THEN doubtful \cup sent
                         ELSE IF taken THEN doubtful \ sent
                         ELSE doubtful
          /\ attempt' = [run |-> run, sent |-> sent, before |-> before, now |-> live,
                         repeats |-> attempt.run = run => attempt.sent = sent]
  /\ UNCHANGED <<site, formats, copying, order>>

Rest == UNCHANGED vars

Next ==
  \/ \E words \in Versions : Deploy(words)
  \/ \E client \in {"browser", "agent"}, address \in {"page", "copy", "internal"}, page \in Pages :
       Ask(client, address, page)
  \/ \E kind \in Kinds : Press(kind)
  \/ \E press \in 1..Newest :
       \/ ReadPage(press)
       \/ FinishCopy(press)
       \/ FailCopy(press)
       \/ ShowSlow(press)
       \/ HideCopied(press)
  \/ \E run \in 1..Len(runs) : RunAgain(run)
  \/ \E outcome \in {"taken", "refused", "silent", "unread"} : Announce(outcome)
  \/ Rest

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ part \in {"formats", "copy", "announce"}
  /\ live \in Versions
  /\ turns \in 0..4
  /\ cache \in [Formats \X Places -> Answers \cup {NoAnswer}]
  /\ asked = NoRequest \/ asked.answer \in Answers
  /\ Newest <= 3
  /\ \A press \in 1..Newest :
       presses[press] \in [kind : Kinds, state : InFlight \cup {"copied", "failed"},
                           words : Words \cup {Missing}]
  /\ reading \in Kinds \cup {"none"}
  /\ shown \in {"quiet", "reading", "copied", "failed"}
  /\ finished \in 0..Newest
  /\ timers \subseteq 1..Newest
  /\ \A run \in 1..Len(runs) : runs[run] \in [words : Versions, announced : BOOLEAN]
  /\ Len(order) = Len(runs)
  /\ busy \in BOOLEAN
  /\ known \in [Pages -> Words \cup {Missing}]
  /\ doubtful \subseteq Pages
  /\ attempt.sent \subseteq Pages

EachClientGetsItsFormat ==
  asked # NoRequest =>
    (asked.answer.format = "markdown") = (asked.client = "agent" \/ asked.address = "copy")

EachAnswerIsOfTheLiveDeploy ==
  asked # NoRequest /\ asked.address # "internal" => asked.answer.words = live[asked.page]

AnInternalAddressIsNotFound ==
  asked # NoRequest /\ asked.address = "internal" => asked.answer.words = Missing

TheClipboardHasTheLastFinishedText ==
  clipboard = IF finished = 0 THEN EarlierText
              ELSE [kind |-> presses[finished].kind, words |-> presses[finished].words]

TheSamePressWaitsForItsRead ==
  \A press \in 2..Newest :
    ~(/\ presses[press].kind = presses[press - 1].kind
      /\ presses[press].state \in InFlight
      /\ presses[press - 1].state \in InFlight)

TheNewestPressGetsItsAnswer ==
  Newest > 0 =>
    LET state == presses[Newest].state IN
    /\ state \in InFlight => shown \in {"quiet", "reading"} /\ reading = presses[Newest].kind
    /\ state \notin InFlight => reading = "none"
    /\ state = "copied" => shown \in {"copied", "quiet"}
    /\ state = "failed" => shown = "failed"

APostNamesOnlyChangedPages ==
  attempt.sent \subseteq {page \in Pages : attempt.before[page] # attempt.now[page]}

ARepeatedAnnouncementSendsTheSamePages == attempt.repeats

NoChangedPageIsLost ==
  Len(order) > 0 /\ ~busy /\ runs[order[Len(order)]].announced =>
    \A page \in Pages : live[page] # Missing => known[page] = live[page] \/ page \in doubtful
====
