# 0052. One Adapter serves one provider account

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0020 D1, 0020 D2, 0020 D4

## Context

`ADR 0020` gives a Workspace at most one active Adapter of each kind, and owners and admins set its secrets.
A person links an email address or a Telegram user to an Adapter. The link names the Adapter.
Behind the Adapter is an account at a provider: a mail account at Resend, or a bot at Telegram.
The person who controls this account can read what Nech sends there, so the link also depends on the account.
This record says which account an Adapter serves, who makes the webhook token of a bot, and what the page and the Audit Events show.

## Decisions

### D1. An Adapter keeps its account while a person is linked

A different account gets a new Adapter. An admin turns the present Adapter off, makes a new one, and each person links again.
Nech refuses these changes with `409` while a live link exists, and saves nothing:

- A new `resend_api_key`, when the Adapter already had one. A key does not name its account, so Nech cannot compare two keys, and it asks Resend nothing.
- A bot token with a different bot number.
- A new reply domain, because the replies of the persons go there.

A bot token is `<bot number>:<secret>`. A new token of the same bot has the same number, so it keeps each link.
`private.adapter_credentials.provider_account` records the number. The database compares it.

When a stored token has no recorded number, the API opens it and gives the number with the id of the row that it compared.
The database refuses the save when this row is not the present one. A token that nobody can open counts as a different account.

With no live link, the mail key and the reply domain can change. The bot can change until the Adapter sends its first notice.
After that, a different bot always needs a new Adapter. Each bot counts its messages from one, and a reply finds its notice by that number.

A person links only to an Adapter that has an account. Without one, the answer is `404`:

- An email link needs a present `resend_api_key`.
- A Link Code needs a bot that Telegram confirmed. `private.adapter_link_codes.provider_account` records its number, and the code links a person through this bot only.

A Workspace has one active Adapter of each kind, so the admin turns the present one off first. A save that makes a second one active gets `409` with a text that says this.
Nech sends no Message for this rule, because it ends no link.

### D2. Each save locks in one order

`set_adapter_credential_in_tx` and `set_telegram_bot_in_tx` lock the secret rows first, then the Adapter `FOR NO KEY UPDATE`. Then they look for a live link, and then they write.
A new link, a claim and an intake take the Adapter `FOR SHARE`. A reseal takes its secret row and then the Adapter.
So each one runs fully before or fully after a change of the account.

The API compares the webhook token of an update before this lock. So the function that uses a Link Code compares the bot number again after the lock.

### D3. Nech makes the webhook token of a bot

An admin saves only the bot token. The door for secrets keeps its input and its answer. It does these steps in order:

1. It examines the admin right and the Adapter.
2. The whole token must match `^[0-9]+:[A-Za-z0-9_-]+$`. If it does not, the answer is `400`, and Telegram gets no call.
3. It calls `getMe`, outside a database transaction. The answer must have the bot number of the token and a username of 4 to 32 characters.
4. It makes a random webhook token. One transaction saves the bot token, the webhook token and the username that Telegram gave.
5. It calls `setWebhook` with the address of this Adapter, the webhook token, and the two kinds of update that Nech reads.

An answer `401` or `404` in step 3 means a wrong token, and Nech answers `400`. For each other answer, and for no answer, Nech answers `503`. Both change nothing.

Each call to Telegram has 3 seconds, with its DNS lookup. So the admin gets an answer also when Telegram stays silent.

When step 5 does not succeed, notices go out and replies wait. The answer then tells the admin to save the bot token again. A second save starts the replies.
When a different save finished later, the answer asks the admin to look at the bot name first. The present token can be of a different bot.

A typed `telegram_secret_token` gets `400`. The migration ends each webhook token that Nech did not make, and a check keeps out new ones.
Replies through such an Adapter start when an admin saves the bot token one time. Notices continue, because they do not use the webhook token.

### D4. Telegram gives the bot name

The username from `getMe` replaces the typed one, so the page for links shows the bot that has the token.
Before the first bot token, the page shows the typed name, and Nech makes no Link Code.
The save of a bot token does not change the version of the Adapter. So a form that is open in a browser can save its other fields.

After that, `set_adapter_in_tx` keeps this username and saves the other fields of the call.
It does not refuse a call with a different username. The web app of the last release sends the username with each edit, also when a person only turns the Adapter off. The CLI sends only what the file has.

### D5. An admin turns an Adapter off in each case

No rule of this record refuses a call that turns an Adapter off.
Under the Read-Only Lock, Nech saves only the turn-off. Each other field and each link stays.
A live link stays, and it works again when the same Adapter is on again. The page shows `Adapter is off` for it.
With no lock, a call that also has a new reply domain turns the Adapter off, saves the domain and ends each link.

### D6. Each change writes an Audit Event

Triggers write these events, so each door and each operator change has the record:

| Event                                                    | Metadata                             |
| -------------------------------------------------------- | ------------------------------------ |
| `adapter.created`, `adapter.disabled`, `adapter.enabled` | Kind                                 |
| `adapter.updated`                                        | Kind and the names of changed fields |
| `adapter_credential.set`                                 | Adapter, purpose and version         |
| `adapter_credential.revoked`, from the migration only    | Adapter, purpose, version and reason |
| `adapter_binding.created`, `adapter_binding.revoked`     | Adapter, kind and the linked person  |

The actor is the person of the session. For a link through a Link Code, it is the person of the code.
A change by an operator has no person, but a new link names the linked person.
No event holds a secret, an address, a username or an id from Telegram. A reseal writes no event of this kind.

### D7. The page for links says who can read the Messages

For email it says: `The person who controls this mail account can read the Messages that Nech sends you here.`
For Telegram it shows the bot name. It adds that this person can change what the linked person sees, and can possibly answer in their name.
Approval decisions stay possible in Telegram.

### D8. An email reply counts one time by the id of the mail

The replay row of an email reply holds a hash of the sender and the `Message-ID` of the mail. A mail with no `Message-ID` counts by the `id` in the answer of Resend.
One mail gives one reply, also when its event or the mail itself comes a second time. The row of a Telegram update holds its `update_id`, as before.

## Domain and effects

Terms. Workspace, Participant, Message, Approval, Adapter, Adapter Binding, Link Code, Adapter Delivery, Audit Event, Read-Only Lock

None. `docs/plans/access-rules-of-channels-guests-events-adapters.md` holds the executable domain block, and `formal/AccessRules.tla` holds the model.

## Consequences

- A new Resend key makes each linked person link again, also for the same mail account.
- An admin tells the persons about a new Adapter, because Nech sends no Message. The page shows which link is off.
- Telegram keeps one webhook for each bot. When two Adapters use the same bot, replies go to the Adapter with the last saved token.
- A bot that moves to a different holder inside Telegram keeps its number, so Nech does not see it. The text on the page names this person.
- When a bot gets a new username in Telegram, the page shows the earlier name until an admin saves the bot token again.
- After an admin changes the bot of an Adapter, a person with a Link Code for the earlier bot makes a new code.
- The web app of the last release shows `Credential update failed.` for a refused secret. For a refused reply domain it shows `Adapter changed. Reload before saving.`
- The CLI shows the text of the API for `400` and `409`. For `503` it shows `Outcome unknown. Check the current state before you try again.` A second save is safe in each case.
- The API needs a public HTTPS address, because Telegram sends updates to no other kind.
- The migration adds two columns, two checks, six functions and three triggers. It replaces five functions and permits a bot username of 4 characters. It adds no table and no role.

## Alternatives considered

- End the links on a new account and send each person a Message. Rejected because one save then sends many Messages while other Messages of the Workspace wait.
- Ask Resend if a new key belongs to the same account. Rejected because Resend keeps a sent mail for a limited time, and a key that can only send cannot read.
- Record the bot of each notice, so that an Adapter can change its bot at any time. Rejected because each reader of a notice then needs the bot too.
- Let a person type the webhook token. Rejected because only Nech and Telegram need it.
- Call Telegram inside the transaction. Rejected because a slow answer then holds the locks of the Adapter.
- Refuse a typed username that differs. Rejected because an edit of a different field then fails in the last release.
