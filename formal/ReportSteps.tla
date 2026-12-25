---- MODULE ReportSteps ----
EXTENDS Naturals, Sequences

CONSTANTS MaxReplies, Window, Gap, MaxClock

VARIABLES clock, thread, seen, read, next, steps, stage, isComplete, phase

vars == <<clock, thread, seen, read, next, steps, stage, isComplete, phase>>

Fixed == {"START", "CI", "DONE"}
Final == {"DONE"}
Named == {"offers", "booking"}
Replies == {"CI", "DONE", "talk"} \cup Named
Message == [kind : Replies \cup {"START"}, at : 0..MaxClock]
Step == [kind : Fixed \cup Named, rounds : 1..(MaxReplies + 1), last : 0..MaxClock, gap : BOOLEAN]
Root == [kind |-> "START", at |-> 0]

IsReport(message) == message.kind # "talk"
IsFixed(message) == message.kind \in Fixed
Reports(messages) == SelectSeq(messages, IsReport)
NewestKind(messages) == messages[Len(messages)].kind

RECURSIVE Unfold(_)
Unfold(folded) ==
  IF folded = <<>> THEN <<>>
  ELSE [n \in 1..Head(folded).rounds |-> Head(folded).kind] \o Unfold(Tail(folded))

RECURSIVE StepOf(_, _)
StepOf(folded, n) ==
  IF n <= Head(folded).rounds THEN Head(folded) ELSE StepOf(Tail(folded), n - Head(folded).rounds)

Init ==
  /\ clock = 0
  /\ thread = <<Root>>
  /\ seen = <<Root>>
  /\ read = <<>>
  /\ next = 1
  /\ steps = <<>>
  /\ stage = "START"
  /\ isComplete = TRUE
  /\ phase = "idle"

Wait ==
  /\ phase # "answered"
  /\ clock < MaxClock
  /\ clock' = clock + 1
  /\ UNCHANGED <<thread, seen, read, next, steps, stage, isComplete, phase>>

Post(kind) ==
  /\ phase # "answered"
  /\ Len(thread) <= MaxReplies
  /\ thread' = Append(thread, [kind |-> kind, at |-> clock])
  /\ UNCHANGED <<clock, seen, read, next, steps, stage, isComplete, phase>>

StartRead ==
  /\ phase = "idle"
  /\ LET replies == Len(thread) - 1
         first == IF replies > Window THEN Len(thread) - Window + 1 ELSE 2
     IN
       /\ read' = <<thread[1]>> \o SubSeq(thread, first, Len(thread))
       /\ isComplete' = (replies <= Window)
  /\ seen' = thread
  /\ next' = 1
  /\ steps' = <<>>
  /\ phase' = "stage"
  /\ UNCHANGED <<clock, thread, stage>>

ReadStage ==
  /\ phase = "stage"
  /\ LET newest == NewestKind(Reports(seen))
         fixed == NewestKind(SelectSeq(seen, IsFixed))
     IN stage' = IF newest \in Fixed THEN newest ELSE IF fixed \in Final THEN "START" ELSE fixed
  /\ phase' = "fold"
  /\ UNCHANGED <<clock, thread, seen, read, next, steps, isComplete>>

TakeMessage ==
  /\ phase = "fold"
  /\ next <= Len(read)
  /\ LET message == read[next]
         count == Len(steps)
         isSame == count > 0 /\ steps[count].kind = message.kind
     IN steps' =
          IF ~IsReport(message) THEN steps
          ELSE IF isSame
            THEN [steps EXCEPT ![count] =
                   [kind |-> message.kind,
                    rounds |-> steps[count].rounds + 1,
                    last |-> message.at,
                    gap |-> steps[count].gap \/ message.at - steps[count].last >= Gap]]
            ELSE Append(steps, [kind |-> message.kind, rounds |-> 1, last |-> message.at, gap |-> FALSE])
  /\ next' = next + 1
  /\ UNCHANGED <<clock, thread, seen, read, stage, isComplete, phase>>

Answer ==
  /\ phase = "fold"
  /\ next > Len(read)
  /\ phase' = "answered"
  /\ UNCHANGED <<clock, thread, seen, read, next, steps, stage, isComplete>>

Next ==
  \/ Wait
  \/ \E kind \in Replies : Post(kind)
  \/ StartRead
  \/ ReadStage
  \/ TakeMessage
  \/ Answer

Spec == Init /\ [][Next]_vars

IsAnswered == phase = "answered"

TypeOK ==
  /\ clock \in 0..MaxClock
  /\ thread \in Seq(Message)
  /\ seen \in Seq(Message)
  /\ read \in Seq(Message)
  /\ next \in 1..(MaxReplies + 2)
  /\ steps \in Seq(Step)
  /\ isComplete \in BOOLEAN
  /\ phase \in {"idle", "stage", "fold", "answered"}

EachReportIsInOneStep ==
  IsAnswered =>
    LET reports == Reports(read)
    IN Unfold(steps) = [n \in 1..Len(reports) |-> reports[n].kind]

NoSilenceIsHidden ==
  IsAnswered /\ EachReportIsInOneStep =>
    LET reports == Reports(read)
    IN \A n \in 1..(Len(reports) - 1) :
         (reports[n].kind = reports[n + 1].kind /\ reports[n + 1].at - reports[n].at >= Gap)
           => StepOf(steps, n).gap

TheStageIsNeverANamedStep == stage \in Fixed

ANamedStepKeepsTheStage ==
  IsAnswered /\ NewestKind(Reports(seen)) \in Named =>
    LET fixed == NewestKind(SelectSeq(seen, IsFixed))
    IN stage = (IF fixed \in Final THEN "START" ELSE fixed)

AShortAnswerSaysSo == IsAnswered => (isComplete <=> Len(read) = Len(seen))
====
