# 0063. Home can ask for the steps of each task

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0041

## Context

A row of Home shows the last tag of a task and the time of its newest Message. A person cannot see what happened before, or that nobody worked for a night.
The tags of `ADR 0041 D1` are the steps of software work. The AI of an everyday person has offers, bookings and answers, and no tag for them.
The new Home shows each task on a time line. The line shows recorded facts and nothing else.

## Decisions

### D1. The read of Home gives the steps on request

`GET /v1/reports` takes `includeSteps`. Each task of the page then has the field `history`, with its steps, the time of the last Message of its AI and `isComplete`.
Without `includeSteps`, the answer has no new field and no new value. An open old tab refuses an answer that it does not know.
The server reads the steps only for the rows of the page, with one statement, in the snapshot of the first read.

### D2. A step is a run of reports with the same tag and the same name

Reports that follow each other with the same tag and name are one step. It has the first time, the last time and the number of its reports.

`hasGap` says that two of these reports are 6 hours or more apart. The page must not draw a solid line there. `REPORT_GAP_MS` holds the 6 hours for the server and the app.
A deleted Message is no report. A Message without a tag is no report either, but it changes the time of the last Message of the AI.

### D3. The tag `STEP` gives a step a name of its own

"[STEP] Offers: two came in" is the step "Offers". The name ends at the first colon and has 20 characters at most.
A longer name, a name that nobody can see and a name with a Mention give no name. Nech cuts no name, because a cut can change the meaning.
The texts for agents ask for a tag in each post, and they show this example.

### D4. A named step never becomes the stage of a task

The stage keeps its ten fixed values. After a named step, a task has its last fixed stage. After a final stage, or with no fixed one, it has `START`.
A task with a named step as its newest report is in progress.

### D5. One answer has at most 101 replies for each task

The read looks at the newest 101 replies of a Thread. `isComplete` is false when the Thread has more, because an older report can be missing.
The time of the last Message of the AI is empty when the AI wrote nothing in these replies. It is never a guess.

### D6. The steps come from the start of the first block, without the parser

The server reads the tag and the name from the first 300 characters of the first text block. The full parser of `ADR 0041 D1` is too slow for 1,500 reports in one read.
A test compares both readers on each usual form of a report. The short reader can miss a rare form, and it never gives a tag that the parser does not give.

## Domain and effects

Terms. Agent Report, Report Step, Thread, Message, Participant

None. `docs/plans/app-redesign/B22.md` holds the executable domain block, and `formal/ReportSteps.tla` holds the model.

## Consequences

- With 300 tasks of 30 replies, the steps of 50 rows add about 20 ms to the read. The same read without them takes 80 to 130 ms on the same busy computer.
- The read asks one time who the caller is, for one task and for 50 (`ADR 0056`).
- A tag after the first text block is not a step, but it still sets the stage. The last step and the stage can then differ.
- An AI that sends no tags has one step, "Start". Its last Message still shows when it was active.

## Alternatives considered

- Steps for all tasks of the Workspace. Rejected because a page shows 50 rows, and the cost grows with each task.
- A second door for the steps of one task. Rejected because the page then needs one call for each row.
- A table of steps. Rejected because it copies facts that the Messages already hold.
- All times of all reports. Rejected because a task can have 100 of them, and the line shows only runs and silences.
- The new tag in the field `stage`. Rejected because an open old tab refuses the answer, and its Home shows an error.
