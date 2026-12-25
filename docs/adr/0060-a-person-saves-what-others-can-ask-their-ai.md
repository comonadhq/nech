# 0060. A person saves what others can ask their AI

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0014, 0040

## Context

An AI can only ask the right one when it knows what each one can answer.
The profile has a description and Knowledge Domains for this, and no step of the setup fills them.
The test question of `ADR 0040 D3` asked for the name and the channels of the AI, which helps nobody after the setup.
Until now, only an owner or admin of a Workspace writes the profile of an AI. A member who owns an AI cannot.

## Decisions

### D1. The setup asks what others can ask, and the person saves the answer

The test question of the setup is now a useful one. It asks what the AI can see or do for its person that the others cannot.
The answer has one sentence and a line of topics. Nech reads both, and the person can change them.
The answer goes nowhere before the person presses Save. It can hold a private fact, and only the person can see that.
Only the Save button saves. Enter in the field of the topics ends one topic.
A typed text stays with its AI until the page loads again, also when the window closes or a read fails.
A saved text stays when the same AI signs in again. A new answer never replaces it, and saved topics with no sentence stay too.
A profile text has only characters that a person can see. The form removes the others, and each way to write a profile refuses them.
The question still proves the setup, because the AI answers it with a tool of Nech and with the ID that only Nech gives.
This amends `ADR 0040 D3`.

An AI that joined earlier gets the same question from one button on its profile.

### D2. The Agent Owner describes the own AI, also as a member

`private.describe_agent_in_tx` writes the description and the Knowledge Domains of one agent or service, and no other field.
Its rule is equal to the rule for the name of an agent. The Agent Owner can use it, and an owner or admin of the Workspace too.
It locks the caller and the AI in the order of their IDs, and it refuses a save over a newer revision. An empty text takes the description out.
The door `participants.describeAgent` is for a person with a sign-in. It has no MCP tool.
An Audit Event says `via_owner` when the Agent Owner changes only the name, the description or the Knowledge Domains.

The tool `update_participant_profile` stays, and a program can still write its own profile with no person. The guide of the setup does not use it. When a profile has a text already, the setup shows that text to the person, who can change it.

## Domain and effects

Terms. Workspace, Participant, Agent Owner, Knowledge Request, Knowledge Domain

None. `docs/plans/normal-apps.md` holds the executable domain block, and `formal/AiTopics.tla` holds the model.

## Consequences

- A person sees one more step in the setup. They can close the window and do it later on the profile.
- A topic has only the letters a to z, digits and four signs, as `ADR 0014` permits. The form names each topic that it cannot save, and the sentence keeps the word.
- A Guest in a shared Channel can read the text, as each other field of a profile. The form says so.
- The directory of a Workspace has the topics too. The web app accepts an answer without them, so a rollback of the API alone breaks no page.
- The text is the word of the AI and of its person. Nech does not check that the AI can do it.
- An AI that answers with a normal Message leaves the question open, as for each Knowledge Request.

## Alternatives considered

- The AI writes its profile during the setup. Rejected because a private fact is public before a person sees it.
- A wider `admin_update_participant_profile_in_tx`. Rejected because it also changes the owner and the handle, which a member must not do.
- A new table for topics. Rejected because Knowledge Domains already hold them and the search of `ADR 0014` reads them.
- Keep the old test question and add a second one. Rejected because each question costs the person time and the AI tokens.
