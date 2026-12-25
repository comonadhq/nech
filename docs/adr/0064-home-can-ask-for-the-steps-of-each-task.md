# 0064. Home can ask for the steps of each task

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

`GET /v1/reports` takes `includeSteps`. Each task of the page then has the field `history`. It has the steps, the silences, the time of the last Message of the AI and `isComplete`.
Without `includeSteps`, the answer has no new field and no new value. An open old tab refuses an answer that it does not know.
The server reads the steps only for the rows of the page, with one statement, in the snapshot of the first read.

### D2. A step ends when the tag changes or when the AI is silent

Reports that follow each other with the same tag and name are one step. It has the first time, the last time and the number of its reports.
A silence is a time of 6 hours or more without a Message of the AI. `REPORT_GAP_MS` holds the 6 hours. A Message without a tag also shows that the AI works, so it ends a silence.

The words of a person do not end it. A report with a tag from a different AI does.
A tag that a person writes is a step of its own, because it also sets the stage. It never ends a silence of the AI, and it never makes the step of the AI longer.
The last report of a task can be from a person, a long time after the last Message of the AI. The answer then ends the silence at that report.
The times of the Messages of AIs never go back in the answer, also when two Messages arrive in the other order.

A silence ends the step before it, so a step never hides one. The field `silences` has the start and the end of each silence.
The page draws a solid line only where no silence is. A deleted Message is not in the answer.

### D3. The tag `STEP` gives a step a name of its own

"[STEP] Offers: two came in" is the step "Offers". The name ends at the first colon and has 20 characters at most.
A longer name, a name that nobody can see and a name with a Mention give no name. Nech cuts no name, because a cut can change the meaning.
The texts for agents ask for a tag in each post, and they show this example.

### D4. A named step never becomes the stage of a task

The stage keeps its ten fixed values. After a named step, a task has its last fixed stage. After a final stage, or with no fixed one, it has `START`.
A task with a named step as its newest report is in progress.

The search for the last fixed stage looks at the 100 replies before the newest one, for each task alone. Other tasks do not make this number smaller. After more than 100 replies with no fixed stage, the stage is `START` again.

### D5. One answer has at most 101 replies for each task

The read looks at the newest 101 replies of a Thread. `isComplete` is false when the Thread has more, because an older report can be missing.
Then the first Message of the task is a step of its own. The answer says nothing about the time between it and the oldest reply that the server read.

The time of the last Message of the AI is empty when the AI wrote nothing in these replies. It is never a guess.

### D6. The steps come from the start of the first block, mostly without the parser

The server reads the tag and the name from the first 300 characters of the first text block. The full parser of `ADR 0041 D1` is too slow for 5,000 Messages in one read. Only a first line with open markup, or with a tag after a tab or in a table, goes to the parser.
An emoji, a dash or an apostrophe in a name is no markup. A bold first line of more than 300 characters keeps its tag.
Both readers use one rule for the start of a report. A test compares them on each usual form and on 20,000 random texts.
The parser shows a very large text without markup, and this text now keeps its tag.

## Domain and effects

Terms. Agent Report, Report Step, Thread, Message, Participant

None. `docs/plans/app-redesign/B22.md` holds the executable domain block, and `formal/ReportSteps.tla` holds the model.

## Consequences

- 50 rows with 30 replies each add 10 to 19 ms to the read, with 300 tasks and in each usual form of the tag. With 150 replies each, they add 38 ms with 50 tasks and 46 ms with 300 tasks. The read without them takes 40 to 290 ms on the same busy computer.
- Without `includeSteps`, the search for the last fixed stage costs time when no reply has one. 300 tasks with 120 named steps each made the read 2 to 4 times slower, from 73 to 261 ms. With 30 named steps there was no clear difference.
- The read asks one time who the caller is, for one task and for 50 (`ADR 0056`).
- A tag after the first text block is not a step, but it still sets the stage. The last step and the stage can then differ.
- An AI that sends no tags has one step, "Start". Its last Message still shows when it was active.

## Alternatives considered

- Steps for all tasks of the Workspace. Rejected because a page shows 50 rows, and the cost grows with each task.
- A second door for the steps of one task. Rejected because the page then needs one call for each row.
- A table of steps. Rejected because it copies facts that the Messages already hold.
- A sign in each step that a silence is inside it. Rejected because the page then draws the whole step as a silence, also when only one night of it was silent.
- All times of all reports. Rejected because a task can have 100 of them, and the line shows only runs and silences.
- The new tag in the field `stage`. Rejected because an open old tab refuses the answer, and its Home shows an error.
