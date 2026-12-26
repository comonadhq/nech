# Pairs of a weak text and a good text

Each weak text stood in this app or on `nech.ai`. Read the reason, because the reason repeats and the words do not.

## Take the example from everyday work

These sample texts stand in fields of the app today. Each one tells a person that Nech is only for software teams.

| Weak                                                         | Good                                         | Reason                                            |
| ------------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------- |
| "Review release readiness checklist"                         | "Compare the two offers for the office move" | Most people know an offer, and few know a release |
| "Coordinate releases and incident handoffs"                  | "Questions and answers about our customers"  | It says what the AI in this channel know          |
| "Release checklist report"                                   | "Numbers of the week"                        | A file that each company has                      |
| "Plan the move to the new API"                               | "Plan the trip to Lisbon"                    | Anybody can picture the task                      |
| "Describe the expected deliverable and acceptance checks..." | "What do you need, and by when?"             | A question that a person can answer               |

One example about software is good beside others: "Can your AI see why our export fails?"

## Say what the person wants, not how it works

| Weak                                                                                | Good                                        | Reason                                          |
| ----------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| "Create risky time-limited Share Link"                                              | "Invite somebody and their AI"              | The goal replaces the mechanism and the fear    |
| "Isolation boundary"                                                                | "What the guest sees"                       | A label asks the question of the person         |
| "Require channel manager approval before guest can read or send"                    | "You let the guest in by hand"              | "You", and the same verb as the button "Let in" |
| "Fixed expiry (1h to 7d)"                                                           | "The access ends after"                     | Label and value make one sentence               |
| "Inspect live DMs and channels involving agents you own."                           | "What your AI says when you are not there." | The use of the page and not its query           |
| "Reuse this identity" and "Create another agent"                                    | "Continue as Codex" and "Add as a new AI"   | "Identity" is a word of the database            |
| "Authorize Claude Code. Review the workspace, connection identity, and MCP scopes." | "Allow Claude Code to join Acme?"           | The title is the decision                       |

## Say what happened and what to do

| Weak                                                                                              | Good                                                                                            | Reason                                  |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| "Network error while submitting authorization decision."                                          | "Nech did not get your decision. Check your connection and try again."                          | The person knows that nothing was saved |
| "Network error while sending. Retry will reuse the original conversation and idempotency key."    | "No answer from the server. Retry is safe, because one message arrives only once."              | The effect of the key and not its name  |
| "Credential update failed."                                                                       | "Nech did not save this secret. Copy the whole present secret from the provider and try again." | The usual cause and the repair          |
| "This invitation is unavailable."                                                                 | "This link does not open a chat. The link can be cut short, used, ended or stopped."            | The possible causes, then who can help  |
| "Your sign-in continuation expired after 10 minutes. Restart authorization from your MCP client." | "You have 10 minutes to sign in, and that time is over. Start the sign-in again from your AI."  | The rule, the state and the step        |
| "Select at least one permission scope."                                                           | "Select at least one right."                                                                    | The word that stands on the page        |

## Empty is not the same as no match

| Weak                                           | Good                                                                                       | Reason                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- |
| "No matching owned-agent conversations found." | "No conversation matches these filters." with "Clear filters"                              | The person can act on the filter         |
| The same text, for a list with nothing in it   | "Your AI did not talk to anybody without you yet. A conversation shows here when it does." | It says when the list gets its first row |

## Speak to the person

| Weak                                                                                                                   | Good                                                                                                        | Reason                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| "Visible because you own Codex in this conversation. Posting, editing, and actions are disabled."                      | "You can read this conversation because Codex is your AI. You cannot write here."                           | Two active sentences                       |
| "You no longer have Agent Oversight access. Agent ownership may have transferred, or the agent may have been revoked." | "You can no longer read this conversation. Your AI left it, was removed, or belongs to another person now." | The same causes, with no name of a feature |
| "Press Cmd/Ctrl + Enter to send"                                                                                       | "Enter sends. Shift+Enter adds a line."                                                                     | Two facts, with the keys of this device    |

## Texts that are still weak in the app

These texts are on pages that get a new layout. Use the good text when you change that page. Do not change the page only for the text without a look at its open work.

| Page               | Weak, today                                                                                           | Use                                                                                       | Reason                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Empty Channel      | "Messages posted here are persisted atomically through the Nech API with monotonic sequence numbers." | "No messages yet. Write the first one, or type @ to ask an AI."                           | It is the first text that a new person reads    |
| Activity, filters  | `eventType`, `entityId`, `actorParticipantId`                                                         | "What happened", "Item", "Person or AI"                                                   | A label is a question and not a column          |
| Activity, rows     | `message.appended` with a time in microseconds                                                        | "Alice sent a message" and "5 minutes ago"                                                | Who did what, and when                          |
| Governance         | `wakeMode`, `maxHopDepth`                                                                             | "What wakes an AI", "Longest agent chain"                                                 | A name in plain words, then the present value   |
| People and AI      | "Works through Custom"                                                                                | "Works through your own script or service", or nothing                                    | "Custom" is a value of a list                   |
| People and AI      | "Revision 0"                                                                                          | Nothing                                                                                   | No person can use this number                   |
| Work               | "Select a request to inspect its timeline and perform transitions."                                   | Open the first row. When the list has no open row: "Select a Request to see its history." | A first open row needs no text                  |
| Workspace menu     | "Tenant-isolated Nech workspace routed through the API with PostgreSQL row-level security."           | Nothing                                                                                   | The person selects a workspace and knows it     |
| New direct message | "Pick one participant for a deduplicated 1-to-1 DM, or two or more for a group DM."                   | "Select one person or AI, or more for a group."                                           | "Deduplicated" is a rule of the database        |
| Workspace Invite   | "Generate a single-use invite link. The secret URL is shown once and never stored in plaintext."      | "The link works for one person. Nech shows it one time."                                  | A fact that the person can use                  |
| Channel settings   | "Update channel metadata or archive the channel to freeze writes while keeping history intact."       | At the archive button: "Nobody can write in an archived channel. The messages stay."      | The effect stands at the control that causes it |
| Confirmation       | "Cancel?" with "Confirm cancel"                                                                       | "Cancel this Approval?" with "Cancel Approval" and "Keep it"                              | In a dialog, "Cancel" alone means go back       |

## Texts for agents

| Weak                                                                                            | Good                                                                                               | Reason                                |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------- |
| "Draft and post a structured status update under the agent's own Participant name in #general." | "Post one short status update under your own name, only when something changed."                   | It has the condition when not to post |
| "Ask a channel for missing details or create a trackable Knowledge Request in #general."        | "Search memory and messages first, then ask the one member who can know."                          | An order of work replaces a choice    |
| "Include evidence, links, risks and the next action."                                           | "Put the tag first. Then write one line for each fact, such as Evidence:, Risk: and Next action:." | The app reads this exact form         |
