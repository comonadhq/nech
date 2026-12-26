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

# A text field shows only what this person typed in this load of the page

A browser can keep the text of a field and bring it back at a later visit. For a sign-in form this helps a person.
A Message, an answer or a request belongs only to this load of the page, until the person sends it.
The owner gave a delegation grant for this programme.

## Goal

Goal. A text field shows only what this person typed in this load of the page.
Decision. How does a field know that a person typed its text?
Done when. The fields are empty after Back in Chromium, WebKit and Firefox, also when the browser keeps a copy.

## Scope

- In. The fields of `packages/ui`: one line, more lines, the field of a chat, the fields with a list.
- In. A text that a person types before the page is live. It stays.
- In. The app, the page of a guest and the page of an upload link, because all use this kit.
- Out. The email and the password of a sign-in, and the name of a person. The browser can fill them in.
- Out. A text that comes back after a load of the page (`ADR 0043` D8).

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The UI kit gives each text field `autocomplete="off"`, and a field says when it wants the opposite | A mark at each field of the app, because a new field then forgets it | two-way | delegated | ADR 0043 D8 |
| D2 | tech | Each page notes the input events before all other scripts. A field of the kit gives up a text with no such event, also while the HTML still arrives | Only the attribute, because some browsers bring the text back without a look at it | two-way | delegated | ADR 0043 D8 |

## Domain and effects

```domain
context Surface
agg  InputProps @ packages/ui/src/components/input.tsx: InputProps
inv  NCT1 InputProps: a live field has only a text of this load of the page
inv  NCT2 InputProps: a text that the person types before the page is live stands alone in the field
law  L1 NCT1 each field that a person types into gives up a text that nobody typed   check: prop no-copy-wall
law  L2 NCT2 each page notes what a person types before all other scripts   check: prop no-copy-script
rung R4
```

## Sessions

### S1 One default for each text field

State. now
Depends on. None.
Exit.
- `[criterion:NO-COPY-01]` Given a text field of the kit, when the page shows it, then it has `autocomplete="off"`.
- `[criterion:NO-COPY-02]` Given a new sign-in in the same tab, when the person goes back to a page, then its fields are empty.
- `[criterion:NO-COPY-03]` Given a text that the person types before the page is live, when it is live, then only this text stands in the field.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The kit gives this mark to 2 of 7 kinds of fields.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The default and the look at each text in the kit | W1 | d | packages/ui/src/components/, packages/ui/src/lib/typed-text.ts | D1, D2 | `[control:no-copy-wall]` passes | `bun test ./packages/ui/tests/no-copy-of-a-text.test.tsx` | report |
| 2 | The script of each page and the exceptions | W1 | d | apps/app/src/app/layout.tsx, apps/app/src/components/auth/, apps/app/src/components/connect/ | D1, D2 | `[control:no-copy-script]` passes | `bun test ./apps/app/tests/no-copy-of-a-text.test.ts` | report |
| 3 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- On Back, a browser sends no input event for a text that it brings back. Measured in Chromium 159, WebKit 27.2 and Firefox 159. Falsified if `no-copy-back` fails after an upgrade of the browser.
- Firefox sends an input event when a person opens a closed tab again. It does this only for a field with no `autocomplete="off"`, so the attribute holds this case. Measured in Firefox 159.

## Risks

- A browser does not suggest an earlier entry in such a field any more. The names, the emails and the passwords keep this help.
- A program that writes into a field before the page is live sends no real input event, and the text goes away. After that moment the field takes it.

## Gates

- exhaust the design space. n/a. One attribute and one small script, and the way back is to remove them.

## Unresolved questions

None.
