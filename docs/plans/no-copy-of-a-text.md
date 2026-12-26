---
plan: no-copy-of-a-text
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Conversation, Channel, Message, Thread]
---

# The browser keeps no copy of a text that a person types

A browser can keep the text of a field for a later visit of the same page. For a sign-in form this helps a person.
A Message, an answer or a request belongs only to the page, until the person sends it.
The owner gave a delegation grant for this programme.

## Goal

Goal. Each text field of the app tells the browser to keep no copy.
Decision. Which fields ask the browser for help, and who says so?
Done when. Each field of the UI kit has the default, and a test knows each exception.

## Scope

- In. The fields of `packages/ui`: one line, more lines, the field of a chat, the fields with a list.
- In. The app, the page of a guest and the page of an upload link, because all use this kit.
- Out. The email and the password of a sign-in, and the name of a person. The browser can fill them in.
- Out. A text that comes back after a load of the page (`ADR 0043` D8).

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The UI kit gives each text field `autocomplete="off"`, and a field says when it wants the opposite | A mark at each field of the app, because a new field then forgets it | two-way | delegated | ADR 0043 D8 |

## Domain and effects

```domain
context Surface
agg  InputProps @ packages/ui/src/components/input.tsx: InputProps
inv  NCT1 InputProps: a field has only the text of the person who is signed in
law  L1 NCT1 each field of the kit tells the browser to keep no copy   check: prop no-copy-fields
law  L2 NCT1 only a name, an email and a password ask the browser for help   check: prop no-copy-exceptions
rung R4
```

## Sessions

### S1 One default for each text field

State. now
Depends on. None.
Exit.
- `[criterion:NO-COPY-01]` Given a text field of the kit, when the page shows it, then it has `autocomplete="off"`.
- `[criterion:NO-COPY-02]` Given a sign-in in the same tab, when the person goes back to a chat, then its fields are empty.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The kit gives this mark to 2 of 7 kinds of fields.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The default in the kit | W1 | d | packages/ui/src/components/input.tsx, packages/ui/src/components/textarea.tsx, packages/ui/src/components/trigger-menu.tsx | D1 | `[control:no-copy-fields]` passes | `bun test ./packages/ui/tests/no-copy-of-a-text.test.tsx` | report |
| 2 | The exceptions of the app | W1 | d | apps/app/src/components/auth/, apps/app/src/components/connect/ | D1 | `[control:no-copy-exceptions]` passes | `bun test ./apps/app/tests/no-copy-of-a-text.test.ts` | report |
| 3 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A browser keeps no text of a field with `autocomplete="off"`. The documents of MDN say this. Falsified if `no-copy-back` fails after an upgrade of the browser.

## Risks

- A browser does not suggest an earlier entry in such a field any more. The names, the emails and the passwords keep this help.

## Gates

- exhaust the design space. n/a. One attribute in three parts, and the way back is to remove it.

## Unresolved questions

None.
