---
plan: scanner-stays-up
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Artefact, Live Scanner]
---

# The virus scanner stays up when a new virus list comes

One evening, no new file in Nech became clean for 20 minutes or more, and nothing showed it.
ClamAV loaded a new virus list beside the old one. The machine has 2 GB, and one list needs 1 GB.
The system then killed ClamAV. The HTTP server stayed and answered `503` until a person started the machine again.

## Goal

Goal. A new virus list, or the end of one part, never leaves the scanner down.
Decision. Can the scanner stay on a machine with 2 GB?
Done when. A new list needs less than 1,500 MB, a scan of that time gets its answer, and a killed ClamAV starts the machine again.

## Scope

- In. The image and the start script of the scanner, the check at the end of a release, and the two runbooks.
- Out. The tries of the worker for one file. They stay at 5 in 15 to 20 minutes.
- Out. An alarm between two releases. It needs a decision about the monitoring.
- Out. A new check of a file with the state `scan_failed`.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | ClamAV loads a new list in place of the old one | A machine with 4 GB, which costs more each month | two-way | delegated | ADR 0024 D3 |
| D2 | tech | The start script looks at both parts each 2 seconds | `wait -n` of bash, which misses a part that the system killed before | two-way | delegated | ADR 0024 D3 |
| D3 | rule | An image without both lists does not build | A warning in the log, which nobody reads | two-way | delegated | ADR 0024 D3 |
| D4 | rule | A scanner that stays down makes a release red | A look by a person | two-way | delegated | ADR 0024 D3 |

## Domain and effects

```domain
context Platform
agg  LiveScanner @ infrastructure/scanner/server.ts: ClamdParseResult
inv  SCN1 LiveScanner: the lists in memory fit into the machine
inv  SCN2 LiveScanner: the scanner comes back when one of its parts ends
inv  SCN3 LiveScanner: a file with a virus is never clean
law  L1 SCN1 the image loads one list and has both lists   check: prop scanner-one-list
law  L2 SCN2 the start script ends with a failure when a part ends, and stays while both live   check: prop scanner-ends
law  L4 SCN3 a scan without an answer of ClamAV is never clean   check: prop scanner-no-answer
law  L3 SCN2 a release waits for a busy scanner and fails for a dead one   check: prop cd-scanner-alarm
rung R4
```

## Sessions

### S1 One list, one watch and one alarm

State. now
Depends on. None.
Exit.
- `[criterion:SCANNER-MEMORY-01]` Given a new virus list, then only one list is in memory. An image without both lists does not build.
- `[criterion:SCANNER-ENDS-01]` Given a part that ends after the start, then the script ends with a failure. It stays while both parts live.
- `[criterion:SCANNER-ANSWER-01]` Given a scan that ClamAV does not finish, then the worker tries again, and the file is not clean.
- `[criterion:SCANNER-ALARM-01]` Given a scanner that stays down, when a release ends, then the release is red.
Proof. `bun run check:all`
Baseline. With 1,900 MB, the old image reached 1,896 MB, and the system killed ClamAV.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Load one list, and ask the scanner at the end of a release | W1 | d | infrastructure/scanner/, tooling/deploy.ts | D1, D4 | `[control:cd-scanner-alarm]` passes | `bun test ./tests` | report |
| 2 | Watch both parts, also directly after the start | W2 | d | infrastructure/scanner/entrypoint.sh | D2 | `[control:scanner-ends]` passes | `bun test ./tests` | report |
| 3 | Refuse an image without both lists, and shorten the reload | W3 | d | infrastructure/scanner/Dockerfile | D1, D3 | `[control:scanner-one-list]` passes | `bun test ./tests` | report |
| 4 | Record the model and the proof | W4 | integrator | docs/, formal/, .astack/ | D1, D2, D3, D4 | All gates pass | `bun run check:all` | report |

## How each step runs

All numbers come from the real image in a container with 1,900 MB. The live machine can be slower.

| Case | Before | Now |
|---|---|---|
| Memory with a new daily list and a reload at the same time | 1,896 MB, ClamAV killed | 1,179 MB |
| Memory while a new main list is tested | not measured | 1,422 MB |
| Time with `503` at a reload, one full processor | not measured | 15 s, and 42 s without `IdleTimeout 5` |
| Time with `503` at a reload, a third of a processor | not measured | 40 s, and 69 s without `IdleTimeout 5` |
| Answer for a scan that starts in a reload | not measured | the right one, for a clean file and for a test virus |
| ClamAV killed directly after its start | `503` for ever | the script ends in some seconds |

Without `IdleTimeout 5`, ClamAV waits 27 s for its own free threads at each reload.

## Proof

- `bun run check:all` passes on the session branch.

## Premises

- Fly starts a machine again when its program ends with a failure. Its documents say 10 times in 5 minutes at most, and then at the next request. Falsified if the machine stays stopped.
- Fly holds a request while the machine is not healthy, and then answers `503`. Such a scan loses one of its 5 tries. Falsified if a file fails because of one reload.

## Risks

- `freshclam` brings the new lists. When it ends, the scanner works with older lists, and nothing shows it.
- The server of ClamAV refuses an address for 6 hours after too many downloads. A new image then does not build, and the old one stays.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
