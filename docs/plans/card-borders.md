---
plan: card-borders
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-31
terms: [UI SDK Gate, Message, Thread]
---

# Opening a thread keeps the message in place

## Goal

Mark the selected Message with a thin inset outline. Keep the height and text position of every row. Use a uniform border for failed messages and pending answers.

## Scope

Check the class lists that the UI SDK Gate reads. Keep plain quotations and pane dividers.

## Domain and effects

```domain
context Surface
agg  TokenViolationList @ tooling/ui-sdk.ts: TokenViolationList
inv  CARD1 TokenViolationList: a rounded or shaded surface has no thick or coloured left stripe
inv  CARD2 TokenViolationList: separate alternatives do not form a class list together
law  L1 CARD1 the gate rejects left stripes with a radius or a background in either order   check: prop card-stripes
law  L2 CARD2 classes combine within one alternative only   check: prop card-classes
rung R4
```

## Sessions

### S1 Check the cards and their class lists

- [criterion:CARD-01] The gate rejects a thick or coloured left stripe on a rounded or shaded surface, including state and responsive variants.
- [criterion:CARD-02] Class helpers and templates preserve the rule. A quotation, a neutral divider and mutually exclusive classes pass.

## Proof

Run the UI SDK Gate and its unit tests. Open a thread in both themes at desktop and phone widths. Check the selected row, scrolling and accessibility.
