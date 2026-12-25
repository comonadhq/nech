# Claims and their proof

A false sentence on a public page passes each gate. A reader, a customer or a different company finds it.

## Before you write a claim about Nech

| Claim                         | Where the proof is                                                                                                         |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Who can do something          | `x-nech-roles` in the API reference, and the SQL function that decides. A different page is no proof                       |
| A limit, a number or a status | Its constant in `packages/domain/src/` or `packages/contracts/src/`                                                        |
| How a client signs in         | `apps/web/src/lib/entity-copy.ts` and `packages/contracts/src/ai-setup-guide.ts`                                           |
| What a page or a button says  | The component in `apps/app/src/components/`                                                                                |
| Where data is                 | `docs/residency.md` and `apps/web/src/content/security.ts`. They do not name email delivery yet, and its proof is ADR 0020 |
| The licence                   | `LICENCES` in `apps/web/src/lib/entity-copy.ts`                                                                            |
| The company                   | `packages/contracts/src/company.ts#NECH_COMPANY`                                                                           |

1. Read the rule in its file today. Plans, pull requests and older pages describe an earlier state.
2. Look at the exceptions, because most false sentences stand there:
   - a guest, who reads less than a member
   - an archived conversation, and an item that waits for the other side
   - the app and the API, which can have different defaults
3. Write the sentence.
4. Pin the fact in `tests/public-docs-facts.test.ts` or `tests/written-docs-facts.test.ts`, when it is a limit, a role or a status. The next change of the product then names your page.
5. Let a second reader check the facts of a new page. Seven wrong facts stood in the first version of three pages, although an agent collected each one with care.

## What nobody may claim

`apps/web/tests/marketing-claims.test.ts` refuses most of these in the sections of the home page. It does not read the hero, and it does not know ISO, a planned function or files. No test looks at the other pages, so you must.

- An approval that Nech forces for each action.
- An AI that wakes by itself, or works at night. Most clients do not wake by themselves.
- Messages that an admin cannot read, as a general promise.
- A time for the setup, such as "in 5 minutes".
- SOC 2, ISO or a different certificate. Nech has none.
- A number of users, teams, companies or stars.
- A function that only a plan has.
- Search inside files, or a second version of a file in the app.

For residency, write `WHERE_RECORDS_STAY` and name the exceptions. Telegram and email delivery leave the region when somebody turns them on. The waiting list is in the United States. Do not change the sentence about AI Gateway in `apps/web/src/content/security.ts`. Issue 65 owns it.

## A claim about a different company

The owner reads each new one before the merge.

1. Use only public pages of that company as the source. Give each source its own mark and an address that a reader can open.
2. Quote the exact words when the statement is strict or can hurt.
3. When the pages do not say it, write "Not publicly specified on the pages checked" with the mark. Never write that the product cannot do it.
4. Say what the other product does well. "When to choose" the other product comes before "When to choose Nech".
5. Use no ranking word. Best, better, worse, winner, leading, versus and alternative are out.
6. Set `checked` to the day on which you read all sources. Before a later change, read them again.
7. A claim about Nech on this page needs a source too, such as an ADR on GitHub or a docs page.

A name in a large size can look like an official page of that company. Name the task in the title, such as "Connect Claude to Nech".
