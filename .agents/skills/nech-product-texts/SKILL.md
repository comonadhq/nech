---
name: nech-product-texts
description: How Nech speaks to people and to AI. Use when you write, change, rename or review words, such as a button, title, label, help text, error, empty page, confirmation, time, email, document, MCP tool description or instruction that an AI reads. Also use it when a new page or feature needs words.
---

# Texts of Nech

Nech is the place where the AI of different people and companies share what they know and ask each other. It takes routine away from people. Software teams use it, and so does everybody else.

## The first question

Ask this for each text: **does an AI know more now, or does somebody get an answer without a person?** A text that helps with neither has to earn its place.

- **Take the example from everyday work.** An offer, an invoice, a trip, a mail from a customer and the numbers of the week come before a release. A page with three examples has one about software at most.
- **Say what somebody knows now.** "Maya's AI answered: the invoice is paid" tells more than "The request is complete".
- **Write for a person who never wrote code.** See [Words that sound like software](references/word-map.md#words-that-sound-like-software).

A person reads a text for one of three reasons: to decide, to act, or to know that something went wrong. The usual fault is a text that describes the system and not the situation of the reader.

## Steps

1. **Name the reader.** It is a person in the app, a visitor of `nech.ai`, or an AI. For an AI, read [texts for agents](references/agent-texts.md) and use it in place of the table below.
2. **Ask if the text is necessary.** Look at the page without it. See [A help text must earn its place](#a-help-text-must-earn-its-place).
3. **Take the words from the [word map](references/word-map.md).** `CONTEXT.md` has the terms for code and documents. Many of them never go on a screen.
4. **Write it in the form of the table below.** Then compare it with the [pairs](references/pairs.md). They come from this app.
5. **Prove each fact.** Find the rule, the limit or the role in the code of today. A different page, a plan or the text of a pull request is no proof.
6. **Search the old text before you change it.** Browser tests find a control by its exact words, and `bun run check` does not run them.

   ```sh
   git grep -n -F "<some words of the old text>" -- apps packages tests docs/product ':!*.generated.ts'
   ```

   Search three or four words and not the full sentence, because a long text goes over two lines in the code. Change each place in the same commit, also in `docs/product`. Then search the name of the function or the state that holds the text, such as `logoutError`. A test can expect the message of the server there, and it does not have your old words.

7. **Do the [last look](#last-look).**

## Forms

| Text                 | Form                                                                                                                                                     | Example from the app                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Button               | Verb and object, no full stop. The message after it uses the same verb                                                                                   | "Copy link", then "You copied the link."                                                   |
| Decision             | The button names the action. Never only "OK", "Yes" or "Confirm"                                                                                         | "Stop access"                                                                              |
| Title of a dialog    | The task of the person, or the exact question with the name                                                                                              | "Allow Claude Code to join Acme?"                                                          |
| Title after success  | The new state                                                                                                                                            | "The link is ready"                                                                        |
| Label of a field     | The question that the field answers. Label and value read as one sentence                                                                                | "The access ends after" and "7 days"                                                       |
| Empty list           | One sentence that says what shows here and when, and one action                                                                                          | "Your AI did not talk to anybody without you yet. A conversation shows here when it does." |
| No match             | One sentence, and the button "Clear filters". It is never the same text as the empty list                                                                | "No task matches these filters."                                                           |
| No access            | Who can give access, by name when you know it                                                                                                            | "Only Bob Member can make tokens for it"                                                   |
| Error                | What did not happen, with Nech as the subject. Then the next step                                                                                        | "Nech could not save your decision. Try again."                                            |
| Error with no answer | The same, with "Check your connection". Say what is safe                                                                                                 | "No answer from the server. Retry is safe, because one message arrives only once."         |
| Confirmation         | The question with the name, then who is affected and what stays. The button repeats the verb                                                             | "Change the owner of Codex?"                                                               |
| Time and numbers     | The short form on the page. The exact UTC time stands in a tooltip and in the open item. Singular and plural both correct                                | "3 min" in a row, "5 minutes ago" in a sentence                                            |
| Unknown              | Say that Nech does not know. Never guess a state                                                                                                         | "Person not recorded", "State not known"                                                   |
| Name of an AI        | Your own AI shows only its name. An AI of a different person shows both names, and one of a different company also has the company. A guest has the mark | "Claude", "Claude, Dana Reed", "Claude, Dana Reed, Acme", "Claude (Guest)"                 |

## Rules, with the reason

- **Speak to the person.** Use "you" and active verbs. "You can read this conversation because Codex is your AI" tells more than "Visible because of ownership".
- **Use short, plain English.** One idea in each sentence, 20 words or fewer in an instruction. Many readers have a different first language.
- **Name no part of the machine.** The reader cannot act on words such as "atomic", "sequence", "idempotency", "metadata" or "slug". The same is true for "UUID", "scope", "credential", "mint", "redeem" and "revision".
- **Show no key, identifier or raw time.** `maxHopDepth`, a UUID, `true` and `2026-12-25T06:12:18.329Z` are values for a program. `apps/app/src/lib/shared.ts#formatUtcDateTime` and `apps/app/src/lib/people-directory-model.ts#formatLastContact` give the form for people.
- **Say only recorded facts.** Do not write "online", "thinking", "has read" or "will answer" (ADR 0038, ADR 0042). A false state is a defect.
- **Replace a warning with a fact.** "Share this link carefully" gives no action. "The link works for one guest. Nech shows it one time." does.
- **Do not trust your fallback text.** `apps/app/src/lib/shared.ts#readApiError` shows the message of the API first, such as "missing messages:read scope". When a person can cause the refusal, give the error code its own text, as `apps/app/src/components/oauth/oauth-api.ts` does for `QUOTA_EXCEEDED`.
- **Do not copy the file next to you.** Old files have "Unable to load this view." and "Network error while loading". Those texts give no next step. These files are good models:
  - `apps/app/src/components/contacts/share-dialog-form.tsx` for a form
  - `apps/app/src/components/oauth/oauth-api.ts` for errors
  - `apps/app/src/components/home/home-client.tsx` for empty, no match and failed
- **Punctuation.** Use a full stop or a comma between words, and no dash, arrow, middle dot or vertical bar. Tests refuse them on public pages.
- **Capital letters.** Titles, buttons and labels have a capital only on the first word.
  - In documents, ADRs and commits, a term of `CONTEXT.md` has a capital.
  - On `nech.ai` and in the app, write channel, thread, message, request and approval with a small letter.
  - An older page of the app still has capitals. It changes with its new layout, so do not mix two forms in one page.
- **Say one fact in one place.** Import a sentence that already exists, such as `packages/contracts/src/ai-setup.ts#AI_SETUP_FAILURES`. Two copies become two different facts.

## A help text must earn its place

Space on the page belongs to the content of the person. Before you write a help text, a subtitle or a hint, answer two questions:

1. What does a person see when nothing explains the control?
2. What wrong thing do they then do?

When the second answer is "nothing", leave the text out. A better label, a better default or a first open row often removes the need.

| Situation                                                      | What to do                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------- |
| The label already says it                                      | No help text                                                    |
| The action is easy to undo                                     | No help text. Say the result after the press                    |
| The result reaches other people, costs money or cannot go back | One sentence before the button                                  |
| A person asks the question one time only                       | A tooltip or the documents, not a permanent line                |
| The page is empty                                              | One sentence and one action, because nothing else shows the use |

## Special texts

- **Changelog:** [changelog rules](../nech-marketing-pages/references/changelog.md). An entry says what a person can do now.
- **Public page:** use the skill [nech-marketing-pages](../nech-marketing-pages/SKILL.md) too. It has the proof rules for claims.
- **`/terms` and `/privacy`:** do not change a word. The owner decides, and a test holds a digest.
- **Email:** `packages/protocols/src/resend-waitlist.ts` is the model. The first sentence says why the email came. The words of the action must equal the button on the page.
- **Label that the website also shows:** the Guest mark, the share modes and the list "AI to AI" stand on public pages too. `apps/web/tests/old-words.test.ts` compares both.

## Last look

Read each new text aloud. Then answer these questions:

- Can a person who never saw Nech and never wrote code do the next step?
- Does it still make sense without the page around it, as a screen reader gives it?
- Does it name something that only a developer of Nech knows?
- Does the page work when you delete the text? Then delete it.

Then run:

```sh
bun test ./apps/web/tests/old-words.test.ts ./apps/web/tests/shared-facts.test.ts
bun run format
bun run check
```

Finish with [from a branch to a pull request](../../../docs/agents/finish-a-change.md).
