---
plan: picture-process-limits
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Artefact]
---

# The process that makes small pictures keeps only what it needs

Anybody in a chat can send a picture, and a program must decode it to draw the small copy.
A process of its own does this. This plan gives that process a short list of calls to the system.

## Goal

Goal. The process that makes small pictures opens no file, no connection and no program, and it changes no other process.
Decision. Which calls does the process need after its start?
Done when. The kernel refuses each other call, each format gives the same picture, and a machine without these limits draws nothing.

## Scope

- In. The start of the process, its list of calls, the first picture of `/ready` and the reason in the log.
- In. One picture of the new image before a release changes a machine.
- Out. The decoder and the look of a small picture.
- Out. A limit for the memory of the process. It ends after 10 seconds, and it ends first when the memory of the machine is low.
- Out. Systems that are not Linux on x86-64. The process works there without the list.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | A list names the calls that the process keeps, and the kernel refuses all others | A list of refused calls, because nobody can prove that it is complete | two-way | delegated | ADR 0061 D5 |
| D2 | tech | The process sets the list itself, before it reads the first byte | A second user or a second service, which need more rights at the start | two-way | delegated | ADR 0061 D5 |
| D3 | rule | Without the list, the process draws nothing | A picture with a warning in the log | two-way | delegated | ADR 0061 D5 |
| D4 | tech | `/ready` waits for one small picture and tells each reason one time | A test in the release only, which sees one machine | two-way | delegated | ADR 0024 D7 |
| D5 | tech | A temporary machine draws one picture with the new image before a release changes a machine | The strategies `canary` and `bluegreen`, which use new machine IDs and so end MCP sessions with an error | two-way | delegated | ADR 0024 D6 |
| D6 | tech | Only the process that draws loads the module of Bun that sets the list. The worker runs on Node and loads the same package | A load at the first use inside the shared package, which a bundler still follows | two-way | delegated | ADR 0061 D5 |

## Domain and effects

```domain
context Platform
agg  PictureProcess @ packages/runtime/src/process-limits.ts: ProcessLimits
inv  PIC1 PictureProcess: the process opens and changes nothing outside its input and its output
inv  PIC2 PictureProcess: no picture comes from a process without its limits
inv  PIC3 PictureProcess: the API stays alive when the process cannot start
law  L1 PIC1 the kernel refuses each call that is not on the list, in all threads   check: prop picture-process-limits
law  L2 PIC2 a kernel that refuses the limits gives a reason and no picture   check: prop picture-process-kernel
law  L3 PIC3 a machine without a free descriptor gives a reason   check: prop picture-process-start
law  L4 PIC2 a machine is ready only after its first picture   check: prop ready-first-picture
law  L5 PIC2 a release stops when its image cannot draw   check: prop release-first-picture
law  L6 PIC3 no file behind a task of the worker imports a module of Bun   check: prop worker-node-imports
rung R4
```

## Sessions

### S1 One list, one first picture and one reason

State. now
Depends on. None.
Exit.
- `[criterion:PICTURE-REACH-01]` Given a process with its limits, when it tries to reach something else, then the kernel refuses each try.
- `[criterion:PICTURE-SAME-01]` Given each format that Nech shows, then the picture has the same bytes as without the limits.
- `[criterion:PICTURE-NONE-01]` Given a process that gets no limits or cannot start, then no picture comes, and the API stays alive.
- `[criterion:PICTURE-READY-01]` Given a machine that cannot draw, then `/ready` is red, and the log has each reason one time.
- `[criterion:PICTURE-WORKER-01]` Given a task of the worker, which runs on Node, then no file behind it imports a module of Bun.
- `[criterion:PICTURE-RELEASE-01]` Given an image that cannot draw in a temporary machine, then its command fails, and `fly.toml` names this command.
Proof. `bun run check:all`
Baseline. 11 tests of the picture process pass on the trunk.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Set the list before the first byte | W1 | d | packages/runtime/ | D1, D2, D3, D6 | `[control:picture-process-limits]` passes | `bun test ./packages/runtime/tests` | report |
| 2 | Draw one picture for `/ready` | W2 | d | apps/api/ | D4 | `[control:ready-first-picture]` passes | `bun test ./apps/api/tests` | report |
| 3 | Draw one picture before a release changes a machine | W3 | d | infrastructure/fly/fly.toml, apps/api/src/check-first-picture.ts, docs/runbooks/ | D5 | `[control:release-first-picture]` passes | `bun test ./tests/b24-ops-assets.test.ts` | report |
| 4 | Record the model and the proof | W4 | integrator | docs/, formal/, .astack/ | D1, D2, D3, D4, D5 | All gates pass | `bun run check:all` | report |

## How each step runs

Two runs recorded each call of Bun 1.4.5 after the limits, with 23 inputs each.
The inputs were each format, damaged files, 48 million points, a slow sender and a small limit for the size.

| What | Result |
|---|---|
| Calls on the list | 41, and three with a rule: a new thread, a signal to itself, and a clock that is not of a process |
| Calls of the list in these runs | 23. The other 18 do the same work in a different way, such as `read` for a pipe |
| Calls that no filter can refuse | `uretprobe` and `uprobe`, which newer kernels use for their own tracing. A direct call reaches nothing, and the first one ends the process |
| Calls that Bun tries and does not need | `clone3`, `epoll_pwait2`, `fallocate`, `ioctl`, `openat`, `prctl` |
| 300 pictures, 6 at a time, on a busy machine | one result for each file, no failure |
| The tests in the image of the API, with 1 GB and no network | all pass |

## Proof

- `bun run check:all` passes on the session branch.

## Premises

- The kernel of the machines at Fly has these filters. Falsified if the release or `/ready` says that the kernel refused the limits.
- The temporary machine has the same kernel as the machines of the API. Falsified if it draws and `/ready` stays red.

## Risks

- A new version of Bun can need one more call. The tests for each format and the first picture of `/ready` show this.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
