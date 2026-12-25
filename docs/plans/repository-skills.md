---
plan: repository-skills
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Channel, UI SDK Gate, Public Page]
---

# Any agent can build and support Nech in the same quality

A new agent has only the general instructions of `AGENTS.md`. The rules for a good page, a good text, a public page or a migration stand in design documents, ADRs, tests and finished pull requests.
This plan gives the repository four skills. An agent finds the right one by itself, with any tool.
The owner asked for it, and the coordinating session approved the plan.

## Goal

Goal. A new agent gets a small job, and its result looks and reads like the rest of Nech and passes CI in the first try.
Decision. In which folder do the skills stand, so that each tool reads the same source?
Done when. Each of ten fresh agents loads the right skill for its small job. Four jobs with a skill keep more rules than without it.

## Scope

- In. Four skills, for the app, the texts, the public pages, and the API with the database.
- In. One document with the steps from a branch to a pull request, which each skill shares.
- In. One table in `AGENTS.md`, a test against decay, and a tool that takes pictures of a view with no database.
- In. The space system that the owner chose, with its numbers and reasons, and with no drawing.
- Out. The weak texts of the app. The skill names them, and the pages change with the new space system.
- Out. Each page, door and migration of the product.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | `.agents/skills` is the source, and `.claude/skills` is a link to it | A copy for each tool, which goes stale. `.claude/skills` as the source, which Codex and Gemini do not read | two-way | delegated | plan |
| D2 | tech | The name of a skill says its job, and `AGENTS.md` has a table | A name such as `ui`. Codex shows only the names, so an agent cannot see the description | two-way | delegated | plan |
| D3 | rule | `SKILL.md` has steps, rules and tests. Long material stands in files beside it | One long file for each skill, which fills the context of the agent | two-way | delegated | plan |
| D4 | rule | An agent does not publish a new claim about a different company alone. The owner reads each new comparison page before the merge | A merge with no question | two-way | delegated | plan |
| D5 | tech | A unit test finds each path, command, link and decision that a skill names and that does not exist | A review by hand | two-way | delegated | plan |
| D6 | rule | A skill holds no count of doors, tools or migrations. It says how to find each one | The present numbers, which are wrong after the next merge | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  SkillFile @ tooling/repository-skills.ts: SkillFile
inv  RSK1 SkillFile: a skill on main names only files, commands, links and decisions that exist
inv  RSK2 SkillFile: each tool reads the same source, and AGENTS.md lists each skill one time
law  L1 RSK1 a wrong name in a skill is a problem, and the skills of this commit have none   check: prop skills-decay-found
law  L2 RSK2 the folder of Claude Code is a link to the source folder   check: prop skills-one-source
rung R4
```

## Sessions

### S1 Four skills, one test and one table

State. now
Depends on. None.
Exit.
- `[criterion:SKILL-NAMES-01]` Given a skill that names a missing file, command, link or decision, when the test runs, then it reports that name.
- `[criterion:SKILL-SOURCE-01]` Given a checkout where the link became a normal file, when the test runs, then its text says how to repair it.
- `[criterion:SKILL-FIND-01]` Given `AGENTS.md`, when an agent reads it, then it finds one row for each skill and a link to each file of the skill.
- `[criterion:SKILL-RULE-01]` Given a rule of a skill that a machine can see, when the product breaks it, then a test names the place.
Proof. `bun run check`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the test against decay | W1 | d | tooling/repository-skills.ts, tests/repository-skills.test.ts | D1, D5 | `[control:skills-decay-found]` finds each planted fault | `bun test ./tests/repository-skills.test.ts` | report |
| 2 | Write the skills for texts, public pages and the backend | W1 | d | .agents/skills/, docs/agents/finish-a-change.md, AGENTS.md | D2, D3, D4, D6 | Each skill passes the test | `bun test ./tests/repository-skills.test.ts` | report |
| 3 | Write the skill for the app and the tool for pictures | W2 | d | .agents/skills/nech-app-ui/, tooling/view-pictures.ts | D3 | The tool finds a planted sideways scroll and a low contrast | `bun run typecheck` | report |
| 4 | Test how agents find and use the skills | W3 | integrator | .agents/skills/ | D2, D3 | The report has the counts with and without each skill | `bun test ./tests/repository-skills.test.ts` | report |
| 5 | Record the model and the proof | W4 | integrator | docs/plans/repository-skills.md, formal/, .astack/ | D1, D5 | All gates pass | `bun run check` | report |
| 6 | Bring the guest page, the email of the waiting list and the words of the owner in line with the skill for texts | W5 | d | apps/app/src/components/guest/, packages/protocols/src/resend-waitlist.ts, tests/waitlist-words.test.ts, tests/secret-tools.test.ts, tests/migration-lock-timeout.test.ts | D3, D5 | `[control:waitlist-one-action]`, `[control:secret-tools-known]` and `[control:migration-lock-limit]` pass | `bun run check` | report |

## How each step runs

- Ten fresh agents get one small job each, with no name of a skill. A script reads which skill they load.
- Four real small jobs run two times, one time with the skills and one time on `main` without them. A judge compares the results and does not know which is which.
- A rule that changes nothing leaves the skill, except when it prevents an expensive mistake.
- At most three agents run at the same time, because other work shares the machine. The test branches stay local and go away.

## Proof

- `bun run check` passes on the session branch.
- The finding test and the test of use stand in the report to the coordinating session.

## Premises

- Codex, Gemini, OpenCode and Claude Code read a skill from these two folders. A test skill loaded in each of them. Falsified if a new version of a tool reads a different folder.
- Cursor and Antigravity name `.agents/skills` in their documents. No test here proves it.

## Risks

- On Windows, git writes the link as a normal file when the setting for links is off. The test then fails and says how to repair it.
- A skill can be wrong although each name in it exists. The person who changes a rule of the product changes the skill in the same pull request.
- The parts of `@nech/ui` do not have all sizes of the space system yet. The skill says that a person changes the part and not the view.
- The owner did not confirm the everyday words yet. The skill gives the questions that find them.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
