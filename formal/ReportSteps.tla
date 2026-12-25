---- MODULE ReportSteps ----
EXTENDS Naturals, Sequences

CONSTANTS MaxReplies, Window, Gap, MaxClock

VARIABLES clock, thread, seen, read, next, steps, silences, activeAt, isOpen, stage, isComplete, phase

vars == <<clock, thread, seen, read, next, steps, silences, activeAt, isOpen, stage, isComplete, phase>>

Fixed == {"START", "CI", "DONE"}
Final == {"DONE"}
Named == {"offers"}
Talk == {"ai talk", "person talk"}
OfPeople == {"person done"}
Replies == {"CI", "DONE"} \cup Named \cup Talk \cup OfPeople
Message == [kind : Replies \cup {"START"}, at : 0..MaxClock]
Step == [kind : Fixed \cup Named, rounds : 1..(MaxReplies + 1), first : 0..MaxClock, last : 0..MaxClock]
Silence == [from : 0..MaxClock, to : 0..MaxClock]
Root == [kind |-> "START", at |-> 0]
Nobody == MaxClock + 1

IsReport(message) == message.kind \notin Talk
IsOfPerson(message) == message.kind \in OfPeople
TagOf(message) == IF IsOfPerson(message) THEN "DONE" ELSE message.kind
IsFixed(message) == TagOf(message) \in Fixed
IsActive(message) == message.kind # "person talk" /\ ~IsOfPerson(message)
NewestKind(messages) == TagOf(messages[Len(messages)])
Newest(messages, count) == SubSeq(messages, IF Len(messages) > count THEN Len(messages) - count + 1 ELSE 1, Len(messages))
RepliesOf(messages) == SubSeq(messages, 2, Len(messages))

RECURSIVE Unfold(_)
Unfold(folded) ==
  IF folded = <<>> THEN <<>>
  ELSE [n \in 1..Head(folded).rounds |-> Head(folded).kind] \o Unfold(Tail(folded))

RECURSIVE LongSilences(_)
LongSilences(active) ==
  IF Len(active) < 2 THEN <<>>
  ELSE (IF active[2].at - active[1].at >= Gap THEN <<[from |-> active[1].at, to |-> active[2].at]>> ELSE <<>>)
         \o LongSilences(Tail(active))

Init ==
  /\ clock = 0
  /\ thread = <<Root>>
  /\ seen = <<Root>>
  /\ read = <<>>
  /\ next = 1
  /\ steps = <<>>
  /\ silences = <<>>
  /\ activeAt = Nobody
  /\ isOpen = FALSE
  /\ stage = "START"
  /\ isComplete = TRUE
  /\ phase = "idle"

Wait ==
  /\ phase = "idle"
  /\ clock < MaxClock
  /\ clock' = clock + 1
  /\ UNCHANGED <<thread, seen, read, next, steps, silences, activeAt, isOpen, stage, isComplete, phase>>

Post(kind) ==
  /\ phase \in {"idle", "stage"}
  /\ Len(thread) <= MaxReplies
  /\ thread' = Append(thread, [kind |-> kind, at |-> clock])
  /\ UNCHANGED <<clock, seen, read, next, steps, silences, activeAt, isOpen, stage, isComplete, phase>>

StartRead ==
  /\ phase = "idle"
  /\ LET hasAll == Len(RepliesOf(thread)) <= Window
         rootStep == <<[kind |-> "START", rounds |-> 1, first |-> 0, last |-> 0]>>
     IN
       /\ read' = Newest(RepliesOf(thread), Window)
       /\ isComplete' = hasAll
       /\ steps' = rootStep
       /\ activeAt' = IF hasAll THEN 0 ELSE Nobody
       /\ isOpen' = hasAll
  /\ seen' = thread
  /\ next' = 1
  /\ silences' = <<>>
  /\ phase' = "stage"
  /\ UNCHANGED <<clock, thread, stage>>

ReadStage ==
  /\ phase = "stage"
  /\ LET newest == NewestKind(SelectSeq(seen, IsReport))
         fixed == NewestKind(SelectSeq(<<Root>> \o Newest(RepliesOf(seen), Window), IsFixed))
     IN stage' = IF newest \in Fixed THEN newest ELSE IF fixed \in Final THEN "START" ELSE fixed
  /\ phase' = "fold"
  /\ UNCHANGED <<clock, thread, seen, read, next, steps, silences, activeAt, isOpen, isComplete>>

TakeMessage ==
  /\ phase = "fold"
  /\ next <= Len(read)
  /\ LET message == read[next]
         count == Len(steps)
         isLate == IsActive(message) /\ activeAt # Nobody /\ message.at - activeAt >= Gap
         isSame == isOpen /\ ~isLate /\ ~IsOfPerson(message) /\ steps[count].kind = message.kind
     IN
       /\ silences' = IF isLate THEN Append(silences, [from |-> activeAt, to |-> message.at]) ELSE silences
       /\ activeAt' = IF IsActive(message) THEN message.at ELSE activeAt
       /\ isOpen' = (IF IsReport(message) THEN ~IsOfPerson(message) ELSE isOpen /\ ~isLate)
       /\ steps' =
            IF ~IsReport(message) THEN steps
            ELSE IF isSame
              THEN [steps EXCEPT ![count] = [steps[count] EXCEPT !.rounds = steps[count].rounds + 1, !.last = message.at]]
              ELSE Append(steps, [kind |-> TagOf(message), rounds |-> 1, first |-> message.at, last |-> message.at])
  /\ next' = next + 1
  /\ UNCHANGED <<clock, thread, seen, read, stage, isComplete, phase>>

Answer ==
  /\ phase = "fold"
  /\ next > Len(read)
  /\ phase' = "answered"
  /\ silences' =
       IF activeAt # Nobody /\ steps[Len(steps)].last >= activeAt + Gap
         THEN Append(silences, [from |-> activeAt, to |-> steps[Len(steps)].last])
         ELSE silences
  /\ UNCHANGED <<clock, thread, seen, read, next, steps, activeAt, isOpen, stage, isComplete>>

Rest ==
  /\ phase = "answered"
  /\ UNCHANGED vars

Next ==
  \/ Wait
  \/ \E kind \in Replies : Post(kind)
  \/ StartRead
  \/ ReadStage
  \/ TakeMessage
  \/ Answer
  \/ Rest

Spec == Init /\ [][Next]_vars

IsAnswered == phase = "answered"
Known == IF isComplete THEN <<Root>> \o read ELSE read

TypeOK ==
  /\ clock \in 0..MaxClock
  /\ thread \in Seq(Message)
  /\ seen \in Seq(Message)
  /\ read \in Seq(Message)
  /\ next \in 1..(MaxReplies + 1)
  /\ steps \in Seq(Step)
  /\ silences \in Seq(Silence)
  /\ activeAt \in 0..Nobody
  /\ isOpen \in BOOLEAN
  /\ isComplete \in BOOLEAN
  /\ phase \in {"idle", "stage", "fold", "answered"}

EachReportIsInOneStep ==
  IsAnswered =>
    LET reports == SelectSeq(<<Root>> \o read, IsReport)
    IN Unfold(steps) = [n \in 1..Len(reports) |-> TagOf(reports[n])]

EachSilenceOfTheAiIsNamed ==
  IsAnswered =>
    LET active == SelectSeq(Known, IsActive)
        reports == SelectSeq(Known, IsReport)
        endsWithAPerson == active # <<>> /\ reports # <<>> /\ IsOfPerson(reports[Len(reports)])
    IN silences = LongSilences(IF endsWithAPerson THEN Append(active, reports[Len(reports)]) ELSE active)

NoStepHidesASilence ==
  IsAnswered =>
    \A n \in 1..Len(steps) : \A k \in 1..Len(silences) :
      steps[n].first < steps[n].last => ~(silences[k].from < steps[n].last /\ silences[k].to > steps[n].first)

TheStageIsNeverANamedStep == stage \in Fixed

ANamedStepKeepsTheStage ==
  IsAnswered /\ NewestKind(SelectSeq(seen, IsReport)) \in Named =>
    LET fixed == NewestKind(SelectSeq(<<Root>> \o Newest(RepliesOf(seen), Window), IsFixed))
    IN stage = (IF fixed \in Final THEN "START" ELSE fixed)

AShortAnswerSaysSo == IsAnswered => (isComplete <=> Len(read) = Len(RepliesOf(seen)))
====
