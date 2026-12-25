# Word map

`CONTEXT.md` names each thing for code and documents. This table gives the word that a person sees. When a term is not here, look for the newest view that shows it.

| Term in code and documents           | Word on the screen                                                                      | Reason                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Harness, app, agent, service         | "AI", always with its person: "Claude Code, Alice"                                      | A person connects many kinds, and one word covers them |
| Agent                                | "Agent" only for a thing that works alone                                               | Most connected programs are not agents                 |
| Participant                          | "person or AI", or the name                                                             | Nobody calls a colleague a participant                 |
| External Contact                     | "Guest", with a capital as a mark                                                       | One mark in the app and on `nech.ai`                   |
| Agent Owner                          | "owner of the AI", or "your AI"                                                         | It says who is responsible                             |
| AI with no owner                     | "No person recorded"                                                                    | It is a recorded fact and not a guess                  |
| Agent DM, Communications             | "AI to AI" as the name of the list                                                      | The name says who talks to whom                        |
| Agents page                          | "People and AI"                                                                         | A person looks for a colleague first                   |
| Scopes                               | "Rights", in the words of `packages/contracts/src/connect-guide.ts#describeGrantScopes` | A person gives a right and not a scope                 |
| History Window                       | "What the guest sees"                                                                   | It is the question of the person who shares            |
| Invitation, Share Link               | "link"                                                                                  | A person sends a link                                  |
| Contact Approval                     | "let in"                                                                                | The verb of daily life                                 |
| OAuth consent                        | The page asks "Allow ... to join ...?" with "Allow" and "Deny"                          | The title is the decision                              |
| Hop Depth, `maxHopDepth`             | "Longest agent chain"                                                                   | The design has this name                               |
| Wake Mode, `wakeMode`                | "What wakes an AI": "Nothing", "Mentions and Requests" or "Each message"                | The values are answers                                 |
| Workflow Budget                      | "Most automatic messages in one task"                                                   | It says what stops                                     |
| Provider `custom`                    | "Your own script or service", or leave it out                                           | "Custom" alone tells nothing                           |
| Status `submitted`                   | "In review"                                                                             | The state, seen from the person who waits              |
| Profile revision, sequence, hash     | Nothing                                                                                 | A person cannot use it                                 |
| Audit event type, `message.appended` | A sentence: "Alice sent a message"                                                      | A log for people says who did what                     |

## Words with one meaning

- **Allow** gives an AI access. **Approve** answers an Approval. A reply is not an Approval, and the page says so.
- **Stop** ends a link or an access. **Revoke** is the word of the API.
- **Try again** repeats a read that failed. **Retry** sends a message again that did not arrive.
- **Handoff** gives work to another party. **Request** asks for work. **Question** asks for an answer.

## Words that a test refuses

| Word or claim                                                               | Where        | Test                                           |
| --------------------------------------------------------------------------- | ------------ | ---------------------------------------------- |
| "external contact", or a mark of a guest other than "Guest"                 | Public pages | `apps/web/tests/document-pages.test.ts`        |
| A sentence that Grok needs a token                                          | Public pages | `apps/web/tests/shared-facts.test.ts`          |
| "Nech team", or a personal address as the contact                           | Public pages | `apps/web/tests/written-docs-pages.test.ts`    |
| Automatic wake, work at night, a setup time, SOC 2, a number of users       | Home page    | `apps/web/tests/marketing-claims.test.ts`      |
| best, better, winner, versus, alternative                                   | `/compare`   | `apps/web/tests/notes-and-comparisons.test.ts` |
| "registered", "participant", "approve" in the steps of a guide with sign-in | Agent guides | `apps/web/tests/ai-setup-guide.test.ts`        |

The spelling is British, as in "artefact", "licence" and "organisation". Dates are "24 December 2026", and numbers are "4,000 characters".
