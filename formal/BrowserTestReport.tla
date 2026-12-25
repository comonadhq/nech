---- MODULE BrowserTestReport ----
EXTENDS Naturals, Sequences
CONSTANT KeepDays

VARIABLES phase, step, close, kept, report, files, age
vars == <<phase, step, close, kept, report, files, age>>

Init ==
    /\ phase = "idle"
    /\ step = "none"
    /\ close = "none"
    /\ kept = FALSE
    /\ report = <<>>
    /\ files = FALSE
    /\ age = 0

StartTest ==
    /\ phase = "idle"
    /\ phase' = "run"
    /\ step' = "none"
    /\ close' = "none"
    /\ kept' = FALSE
    /\ report' = <<>>
    /\ UNCHANGED <<files, age>>

RunStep(result) ==
    /\ phase = "run"
    /\ step' = result
    /\ phase' = "close"
    /\ UNCHANGED <<close, kept, report, files, age>>

CloseContext(result) ==
    /\ phase = "close"
    /\ close' = result
    /\ kept' = (kept \/ result = "failed")
    /\ phase' = "report"
    /\ UNCHANGED <<step, report, files, age>>

ReportTest ==
    /\ phase = "report"
    /\ report' = (IF step = "failed" THEN <<"step">> ELSE <<>>)
                 \o (IF kept THEN <<"close">> ELSE <<>>)
    /\ phase' = "save"
    /\ UNCHANGED <<step, close, kept, files, age>>

SaveFiles ==
    /\ phase = "save"
    /\ files' = (report # <<>>)
    /\ age' = 0
    /\ phase' = "idle"
    /\ UNCHANGED <<step, close, kept, report>>

NextDay ==
    /\ phase = "idle"
    /\ files
    /\ age' = age + 1
    /\ files' = (age' < KeepDays)
    /\ UNCHANGED <<phase, step, close, kept, report>>

Next ==
    \/ StartTest
    \/ \E result \in {"passed", "failed"} : RunStep(result) \/ CloseContext(result)
    \/ ReportTest
    \/ SaveFiles
    \/ NextDay
Spec == Init /\ [][Next]_vars

Reported == phase = "save" \/ (phase = "idle" /\ step # "none")

TypeOK ==
    /\ phase \in {"idle", "run", "close", "report", "save"}
    /\ report \in {<<>>, <<"step">>, <<"close">>, <<"step", "close">>}
    /\ files \in BOOLEAN /\ kept \in BOOLEAN
    /\ age \in 0..KeepDays
FirstErrorStays ==
    (Reported /\ step = "failed") => (report # <<>> /\ Head(report) = "step")
FailedCloseIsNamed ==
    (Reported /\ close = "failed") =>
        (report # <<>> /\ report[Len(report)] = "close")
GoodTestIsGreen ==
    (Reported /\ step = "passed" /\ close = "passed") => report = <<>>
FilesOnlyOfFailedTests == (phase = "idle" /\ files) => report # <<>>
FilesGoAway == files => age < KeepDays
====
