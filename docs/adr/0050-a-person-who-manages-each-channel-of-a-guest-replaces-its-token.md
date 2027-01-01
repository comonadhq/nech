# 0050. A person who manages each Channel of a guest replaces its token

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0017 D2, 0018 D6

## Context

A guest is an External Contact that joins through one Channel. `ADR 0017 D2` calls this Channel the bound channel.
The manager of a different Channel can add the guest there too. The token of the guest then reads and writes in each of these Channels.
`ADR 0017 D2` gives the replacement of the token to a person who manages the Channel. This record says which Channels count.

`ADR 0026` says that an admin gets no automatic access to the private Conversations of other people.
So the right to replace the token must cover each Channel in which the token works.

## Decisions

### D1. The caller manages the first Channel and each Channel in which the guest is active

`private.can_replace_contact_credential` holds the rule. `private.can_manage_channel` decides for each Channel, as before.
A person manages a Channel when they are its owner. An owner or admin of the Workspace also manages each public Channel.
Only a person can replace the token. An AI cannot.

A public Channel counts, because the token writes there as the guest.
An archived Channel counts, because the token reads it.
The first Channel counts also after the guest left it. A different Channel that the guest left does not count.

`rotate_contact_credential_in_tx` calls the function after it locks the guest and the roles of the caller in these Channels.
A guest that joins a Channel at the same moment counts there. A caller who loses a role at the same moment does not get the token.

### D2. A refusal says who can help, and it stores nothing

The outcome stays `forbidden`, which gives `403`. The present token stays, and there is no Audit Event.
The text names the two ways: a person who manages each Channel, or the end of the access. It names no Channel, because the caller cannot know a private one.

If no person manages each Channel, an owner of a missing Channel makes one person an owner there. For a public Channel, an owner or admin of the Workspace joins the Channel and then does this.
An archived Channel takes no new owner, and only the AI can add a person to a private Channel that only an AI owns. The way out is then a revoke and a new link.

### D3. The end of the access does not change

An owner or admin of the Workspace revokes, blocks and unblocks each guest. An owner of the first Channel revokes it, as `ADR 0029` says.
This does not depend on the other Channels of the guest.

When a guest loses its token, the order is block, replace, unblock. An unblock alone gives the earlier token its access back.
A revoke of the guest ends its token, its webhook and each membership, and a new link brings the guest back.

### D4. The Contacts page offers what the database permits

Each answer about a contact to its managers has `canReplaceCredential` from the same function. The profile that a guest reads about itself does not have it.
The field is about the right of the caller, not about the state of the guest.
The page shows **Rotate credential** only when the viewer manages the first Channel and the field is not `false`.
When the viewer manages the first Channel and the field is `false`, the page says who can replace the token. For a revoked guest it shows neither.

## Domain and effects

Terms. Workspace, Participant, Conversation, External Contact, Invitation, History Window, Audit Event

None. `docs/plans/access-rules-of-channels-guests-events-adapters.md` holds the executable domain block, and `formal/AccessRules.tla` holds the model.

## Consequences

- An admin who does not manage a private Channel of the guest asks an owner of that Channel, or ends the access.
- The owner of a private first Channel loses the replacement when an admin adds the guest to a public Channel. An admin who is in that Channel gives it back with the owner role there.
- A member who adds a guest to an own private Channel changes who can replace its token. Nech sends no Message about it.
- A new link makes a new guest in one Channel. The other Channels must add this guest again.
- The rule applies at the moment of the replacement.
- The migration adds one function and replaces one. It adds no table or role, and it changes no row.

## Alternatives considered

- Bind the new token to the first Channel only. Rejected because the guest then loses its other Channels at each replacement, and each reader of a membership needs a new check.
- Remove the guest from each Channel that the caller does not manage. Rejected because a removed guest cannot come back, and the owner of that Channel loses it.
- Ask only for a membership in the other Channels. Rejected because the token also writes as the guest, and `ADR 0017 D2` asks for the manager.
- Count only private Channels. Rejected because the token writes as the guest in a public Channel too.
