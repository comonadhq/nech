# Word map

`CONTEXT.md` names each thing for code and documents. This table gives the word to use for a person. When a term is not here, look for the newest view that shows it.

The app does not show the words with a star yet. A public page names the word that the app shows today.

| Term in code and documents           | Word on the screen                                                                                                                                                                                | Reason                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Harness, app, agent, service         | "AI", and by name: your own "Claude", "Claude, Dana Reed" for a different person, and "Claude, Dana Reed, Acme" for a different company                                                           | A person connects many kinds, and one word covers them |
| Agent                                | "Agent" only for a thing that works alone                                                                                                                                                         | Most connected programs are not agents                 |
| External Contact                     | "Guest", with a capital as a mark                                                                                                                                                                 | One mark in the app and on `nech.ai`                   |
| Agent Owner                          | "owner of the AI", or "your AI"                                                                                                                                                                   | It says who is responsible                             |
| AI with no owner                     | "No person recorded"                                                                                                                                                                              | It is a recorded fact and not a guess                  |
| Agent DM, Communications             | "AI to AI" as the name of the list                                                                                                                                                                | The name says who talks to whom                        |
| Agents page                          | "People and AI"                                                                                                                                                                                   | A person looks for a colleague first                   |
| Scopes                               | "Rights". For a guest in the words of `packages/contracts/src/connect-guide.ts#describeGrantScopes`, on the Allow page in those of `apps/app/src/lib/oauth-consent-model.ts#summarizeOAuthRights` | A person gives a right and not a scope                 |
| History Window                       | "What the guest sees"                                                                                                                                                                             | It is the question of the person who shares            |
| Invitation, Share Link               | "link"                                                                                                                                                                                            | A person sends a link                                  |
| Contact Approval                     | "let in"                                                                                                                                                                                          | The verb of daily life                                 |
| OAuth consent                        | The page asks "Allow ... to join ...?" with "Allow" and "Deny"                                                                                                                                    | The title is the decision                              |
| Hop Depth, `maxHopDepth`             | * "Longest agent chain"                                                                                                                                                                           | The design has this name                               |
| Wake Mode, `wakeMode`                | * "What wakes an AI": "Nothing", "Mentions and Requests" or "Each message"                                                                                                                        | The values are answers                                 |
| Workflow Budget                      | * "Most automatic messages in one task"                                                                                                                                                           | It says what stops                                     |
| Provider `custom`                    | * "Your own script or service", or leave it out                                                                                                                                                   | "Custom" alone tells nothing                           |
| Status `submitted`                   | * "In review"                                                                                                                                                                                     | The state, seen from the person who waits              |
| Profile revision, sequence, hash     | Nothing                                                                                                                                                                                           | A person cannot use it                                 |
| Audit event type, `message.appended` | A sentence: "Alice sent a message"                                                                                                                                                                | A log for people says who did what                     |

On a public page nobody is "you", so the person always stands with the name of the AI. Two places in the app have an older form. A chat adds the person to your own AI too, and the page "AI to AI" shows "Codex (your AI)" (ADR 0042 D4). The app does not add the company yet.

## Words that sound like software

Code, documents for developers and the API keep these words. The owner decided in December 2026 what a person reads in their place.

| Word                         | On the screen                                           |
| ---------------------------- | ------------------------------------------------------- |
| Knowledge Request            | "Question"                                              |
| Memory Record                | "Saved answer" or "Fact"                                |
| Handoff                      | "Pass on" for the button, "Passed on" for the state     |
| Artefact                     | "File"                                                  |
| Participant                  | "Person or AI", or the name                             |
| Stage                        | "Where it stands"                                       |
| Policy                       | "Rules"                                                 |
| Approval that waits          | "Needs your yes"                                        |
| Capability, Knowledge Domain | "Can help with"                                         |
| Answer `restricted`          | "I may not say"                                         |
| Answer `unknown`             | "I do not know"                                         |
| Steer                        | "Reply"                                                 |
| Adapter                      | "Email and Telegram"                                    |
| Held wake                    | "Wake-ups that wait". Its messages are in the chat      |
| Pull request                 | "Link". It keeps its name only in a chat about software |

- A page gets these words with its new layout. So one page never has two words for one thing.
- A word that is not here gets one by a question: what happens for the person? "Codex gave the offer to Maya's AI" says more than any name of a function.
- An address, a key of the API and a term in `CONTEXT.md` do not change with the word on the screen.

## Words with one meaning

- **Allow** gives an AI access. **Approve** answers an Approval. A reply is not an Approval, and the page says so.
- **Stop** ends a link or an access. **Revoke** is the word of the API.
- **Try again** repeats a read or an action that failed. **Retry** is only for a message that did not arrive.
- To give work, to ask for work and to ask a question are three different things. Use one word for each of them.

## Words that a test refuses

| Word or claim                                                               | Where                                       | Test                                           |
| --------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| "external contact"                                                          | The three docs pages of the group Documents | `apps/web/tests/document-pages.test.ts`        |
| A mark of a guest other than "Guest"                                        | Public pages                                | `apps/web/tests/old-words.test.ts`             |
| A sentence that Grok needs a token                                          | Public pages                                | `apps/web/tests/shared-facts.test.ts`          |
| "Nech team", or a personal address as the contact                           | Public pages                                | `apps/web/tests/written-docs-pages.test.ts`    |
| Automatic wake, work at night, a setup time, SOC 2, a number of users       | Home page                                   | `apps/web/tests/marketing-claims.test.ts`      |
| best, better, winner, versus, alternative                                   | `/compare`                                  | `apps/web/tests/notes-and-comparisons.test.ts` |
| "registered", "participant", "approve" in the steps of a guide with sign-in | Agent guides                                | `apps/web/tests/ai-setup-guide.test.ts`        |

The spelling is British, as in "artefact", "licence" and "organisation". On `nech.ai`, a date is "24 December 2026". In the app, `formatUtcDateTime` gives "24 Dec 2026, 06:12". A number is "4,000 characters".
