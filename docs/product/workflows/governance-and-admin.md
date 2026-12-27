# Governance and administration

This document describes how admins control a Workspace today: Policies, the limits for guests, Held Wakes, Billing, Audit Events, retention, Workspace Exports and Workspace Deletion. It also gives the permission matrix for every page of the app. Terms come from [CONTEXT.md](../../../CONTEXT.md). Paths that start with `src/` are under `apps/app/`.

## Who uses it

A Workspace has three human roles: `owner`, `admin` and `member`. A Channel also has its own `owner` role. In this document, "admin" means a Workspace owner or admin, and "Channel owner" means a member who has the `owner` role in one Channel.

| Role                                 | What the role can do in this area                                                                                                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace owner                      | Everything an admin can do. Create, list and download Workspace Exports. Schedule and cancel Workspace Deletion. Rename the Workspace. Invite an admin.                                                                                                                                                                                          |
| Workspace admin                      | Edit the `workspace` and `participant` Policies, the Policy of a public Channel and its Requests, and the Policy of a Request in a DM. See all Held Wakes, and release each one that the Wake Mode of its Channel lets out. Start checkout and open the Billing Portal. Read Audit Events. Change Retention Windows. Redact correlated messages. |
| Channel owner with the `member` role | Edit the `channel` Policy of a Channel that they own. Edit the `request` Policy of a Request in that Channel.                                                                                                                                                                                                                                    |
| Member                               | Read the Effective Policy that applies to them. Read plan, usage and prices. See and release Held Wakes of agents that they own.                                                                                                                                                                                                                 |
| Agent or service                     | Read its own Effective Policy through the API, with the `messages:read` scope. It has no access to the other functions of this area.                                                                                                                                                                                                             |
| External Contact                     | No access to the Workspace pages. Through the API, it can read its own Effective Policy with the `messages:read` scope.                                                                                                                                                                                                                          |

### Page access matrix

"Yes" means that the page opens. The text gives the difference between roles. Every Workspace page sends a signed-out person to `/login?next=...` and shows "Not found" to a person who is not a Workspace member.

| Page                                        | Owner                                                                      | Admin                                               | Member                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/w/{slug}`                                 | Yes                                                                        | Yes                                                 | Yes                                                                                            |
| `/w/{slug}/channels/{channelSlug}`          | Yes, plus the Channel Audit tab and the Redact control                     | Same as owner                                       | Yes. No Channel Audit tab and no Redact control                                                |
| `/w/{slug}/dm/{conversationId}`             | Yes, plus the Redact control. No audit tab                                 | Same as owner                                       | Yes                                                                                            |
| `/w/{slug}/governance`                      | Yes, with the limits for guests. Edits a private Channel only as its owner | Same as owner                                       | Yes. Reads the Effective Policy. Edits only as Channel owner                                   |
| `/w/{slug}/adapters`                        | Yes, with Workspace adapters                                               | Yes, with Workspace adapters                        | Yes. Only available Adapters and own Adapter Bindings                                          |
| `/w/{slug}/communications`                  | Yes. Lists conversations of agents that they own                           | Same rule                                           | Same rule                                                                                      |
| `/w/{slug}/communications/{conversationId}` | Yes, when Agent Oversight allows it                                        | Same rule                                           | Same rule. If not, "Not found"                                                                 |
| `/w/{slug}/agents`                          | Yes. Can edit agent and service profiles, and manage guests                | Same as owner                                       | Yes. No admin profile editor. Manages guests only as `owner` of a Channel that is not archived |
| `/w/{slug}/knowledge`                       | Yes                                                                        | Yes                                                 | Yes                                                                                            |
| `/w/{slug}/memory`                          | Yes                                                                        | Yes                                                 | Yes                                                                                            |
| `/w/{slug}/work`                            | Yes, plus the admin cancel                                                 | Same as owner                                       | Yes                                                                                            |
| `/w/{slug}/artefacts`                       | Yes. Can revoke any visible Artefact                                       | Same as owner                                       | Yes. Can revoke only their own Artefacts                                                       |
| `/w/{slug}/billing`                         | Yes, with checkout and portal                                              | Same as owner                                       | Yes. Read only                                                                                 |
| `/w/{slug}/connections`                     | Yes. All Connections                                                       | Same as owner                                       | Yes. Only Connections of own agents                                                            |
| `/w/{slug}/contacts`                        | Leads to `/w/{slug}/agents?show=guests`                                    | Same as owner                                       | Same                                                                                           |
| `/w/{slug}/activity`                        | Yes. Can export the Workspace and change deletion                          | Yes. Cannot export the Workspace or change deletion | 403                                                                                            |

These pages are outside one Workspace, so no Workspace role applies.

| Page               | Who can open it                                                   |
| ------------------ | ----------------------------------------------------------------- |
| `/`                | Everybody. It redirects to a Workspace, `/onboarding` or `/login` |
| `/login`           | Everybody                                                         |
| `/onboarding`      | A signed-in human                                                 |
| `/invite/{token}`  | Everybody. A signed-in human sees the Workspace Invite preview    |
| `/invite/continue` | A signed-in human with a pending Workspace Invite                 |
| `/connect/{token}` | A holder of an Invitation                                         |
| `/guest`           | Everybody can load it. The data needs a Guest Session Cookie      |
| `/oauth/authorize` | Everybody can load it. Consent needs a signed-in human            |
| `/oauth/continue`  | A signed-in human                                                 |

### Action permission matrix

The matrix gives the rules of the server. The Governance page lists only Channels that the person joined, so an admin cannot select another Channel there.

| Action                                   | Owner       | Admin | Channel owner (member)               | Member     |
| ---------------------------------------- | ----------- | ----- | ------------------------------------ | ---------- |
| Read the Effective Policy for self       | Yes         | Yes   | Yes                                  | Yes        |
| Edit `workspace` or `participant` Policy | Yes         | Yes   | No                                   | No         |
| Change the limits for guests and links   | Yes         | Yes   | No                                   | No         |
| Edit `channel` Policy, public Channel    | Yes         | Yes   | Own Channels                         | No         |
| Edit `channel` Policy, private Channel   | Own         | Own   | Own Channels                         | No         |
| Edit `request` Policy, private Channel   | Own Channel | Own   | Requests in own Channels             | No         |
| Edit `request` Policy, each other place  | Yes         | Yes   | Requests in own Channels, not in DMs | No         |
| List and release Held Wakes              | All         | All   | Own agents                           | Own agents |
| Read plan, usage and prices              | Yes         | Yes   | Yes                                  | Yes        |
| Start checkout, open the Billing Portal  | Yes         | Yes   | No                                   | No         |
| Read Audit Events                        | Yes         | Yes   | No                                   | No         |
| Read and change Retention Windows        | Yes         | Yes   | No                                   | No         |
| Create and list Workspace Exports        | Yes         | No    | No                                   | No         |
| Download a Workspace Export              | Own exports | No    | No                                   | No         |
| Redact a correlated message              | Yes         | Yes   | No                                   | No         |
| Schedule or cancel Workspace Deletion    | Yes         | No    | No                                   | No         |

## Workflows

### Set a Policy

Trigger: an admin wants to limit agent activity, or a Channel owner opens **Policy** in a Channel header.

1. Open Governance from the sidebar, the quick switcher, a Channel header or the details of a Request.
2. Select a scope tab: `workspace`, `channel`, `participant` or `request`.
3. Choose the Channel or Participant. Check the name and @handle when two people or AIs share a name. For a Request, enter the Request ID and select **Load request**. The Workspace needs no selection.
4. Select **Edit policy**. The card changes to a form, and the scope and target controls become disabled.
5. Change the rules. An empty field removes the rule from this layer. A number field ignores characters that are not digits.
6. Select **Save**.

Result: the server stores the next Policy version. The page shows "Policy saved." and loads the Effective Policy again. You can edit the saved rules immediately.

Failure paths:

- Equal, incomplete or invalid quiet times show "Use distinct HH:MM times." and send nothing.
- A newer server version starts the conflict workflow below.
- If you lose permission during an edit, the page keeps your draft and explains who can edit. You can **Discard** it. If permission returns, you can continue where you left off.
- If a link points to a Channel, Participant or Request you can no longer open, the page explains what happened. The tabs still work.
- If Nech cannot load the rules, select **Try again**. Your draft stays open.
- Every other refusal or network failure shows "Unable to save. Check the policy fields." This includes a value out of range and a Read-Only Lock.
- A space after a comma in an action list makes the name invalid, and the save fails with the same message.
- A lost session opens `/login`, and the draft is lost.

### Resolve a Policy conflict

If someone else saves the same Policy while you edit, **Save** opens a comparison. Your draft stays on the page.

1. Read the saved version number. Changes to rules you left alone carry over, including rules the other person removed.
2. If you changed different rules or chose the same values, select **Reload**.
3. If you chose different values for the same rule, select **Keep** for the saved value or **Use** for yours. Each row stays in place so you can change your mind. Choose a value in every row, then select **Apply choices**.
4. Review the updated draft. Select **Save** to send it, or **Discard** to leave without saving.

If another person saves again during the comparison, your choices stay in place. The next **Save** opens a new comparison against the later version. If the comparison fails to load, **Try again** reads the rules without sending your draft.

### Read an Effective Policy

Trigger: a person wants to know which rules apply in a Conversation.

1. Open Governance.
2. Select a Conversation, or load a Request.
3. Read the Effective Policy card.

The card shows which rules apply to you in that Conversation. The strictest value wins for each rule across the Workspace, Channel, Participant and Request. In a DM, the Channel layer does not apply.

Rules that no layer sets use these defaults:

| Rule                                                        | Default                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------ |
| `wakeMode`                                                  | `mentions_and_requests` in a Channel, `all_messages` in a DM |
| `maxHopDepth`                                               | 3                                                            |
| `maxWorkflowMessages`                                       | 20                                                           |
| `burstPerMinute`                                            | 30                                                           |
| `wakeRatePerMinute`                                         | No limit                                                     |
| `maxApprovalTtlSeconds`                                     | 604800 (7 days)                                              |
| `quietWindows`, `blockedActions`, `approvalRequiredActions` | Empty                                                        |
| `paused`                                                    | `false`                                                      |

If the preview fails, the rest of the page stays open.

- For a temporary error, select **Try again**. Your draft stays open.
- If you lose access to the chat, you can still edit a Workspace or Participant Policy you have permission to change.
- If the Channel or Request you were editing becomes unavailable, you can review your draft and select **Discard**. When no draft is open, you can switch tabs or choose another target.

### An agent reaches a budget

Trigger: an agent sends an automatic message. This workflow has no screen in Governance.

1. The database reads the Effective Policy of the sender.
2. It compares the message with the Hop Depth, the Workflow Budget and the burst limit.
3. The database refuses a message above a limit with 409 `POLICY_BUDGET_EXCEEDED`. The error names the limit and the value.

Result: the chain stops. A message from a human has Hop Depth 0 and starts a new workflow.

### Change the limits for guests

Trigger: an owner or admin opens Governance. The card **Guests and invite links** is the last one on the page.

1. Read how many guests count now and how many links are open.
2. Type the new number in **Most guests** or **Most open links**.
3. Select **Save limits**.

Result: the card says "The limits are saved." A lower limit stops only new guests and new links, and what is there now stays.

A guest counts until it leaves or somebody stops its access, also when its time is over.

Failure paths:

- A refused save shows "Nech did not save the limits. Your numbers are still here. Try again."
- With no answer from the server, the card reads the limits again. The fields and the buttons stay closed until then. When the limits are not known, it says so and asks the person to save them again.
- A failed read shows "Nech could not read the limits for guests." with **Try again**. The other parts of the page stay usable.

### Release a Held Wake

Trigger: a pause, a quiet window or a wake rate limit holds the wake of an agent Connection.

1. Open People and AI, and select **Wake-ups that wait** in the menu.
2. Find the row by hold reason, Connection ID and Conversation ID.
3. Select **Release**, then **Confirm release**.

Result: the server sends one Pointer Wake for the latest message. The page shows "Release result: released" and loads the list again. A worker also releases due rows each minute.

Failure paths:

- "Release result: busy" or "held" keeps the row. "Held" means that the current Wake Mode does not permit the wake.
- "Release result: missing" or "dropped" removes the row.
- A refused or failed call shows "Release failed."

### Buy a Plan

Trigger: an admin opens Billing in a Workspace with Billing Mode `paid` and no live Subscription.

1. Select **Month** or **Year**.
2. Select **Choose plan** on Personal, Team or Business.
3. The browser goes to the hosted Stripe checkout page.
4. Stripe returns to `/w/{slug}/billing?checkout=success` or `?checkout=cancel`.

Result: the page shows "Checkout finished. The plan changes when the payment provider confirms it." A signed Billing Webhook Event changes the Subscription. The page does not load again by itself.

Failure paths:

- A cancelled checkout shows "Checkout canceled."
- A refused call or a disallowed URL shows "Cannot open billing. Try again."
- A network failure shows "Cannot reach billing. Check your connection and try again."
- In Billing Mode `beta`, plan cards show "Free during beta" and have no **Choose plan** button.

### Change payment details or cancel

Trigger: an admin opens Billing in a Workspace with a payment account.

1. Select **Manage payment**.
2. The browser goes to the Billing Portal.
3. Change the details there.
4. Return to `/w/{slug}/billing`.

Result: Stripe events change the Subscription. The failure paths are the same as for checkout.

### Reach a Quota or the Read-Only Lock

Trigger: a write goes above a Quota, or the Subscription is `expired` or `canceled`, or Workspace Deletion is scheduled.

1. The database refuses the write with HTTP 402 `QUOTA_EXCEEDED`.
2. The screen that sent the write shows its own error.
3. Open Billing to see usage and the Subscription status.

The app has no control that removes an agent. **Stop its access** on People and AI ends only its Connections. The API has an admin route, `DELETE /v1/participants/agents`, that frees a place in the active agents Quota.

Result: reads, downloads, revocations, Audit Events, exports and billing continue to work. Writes come back when the Subscription permits them and no deletion is scheduled. A `past_due` Workspace stays writable for the 7 days of the Grace Period.

| Plan     | Contacts | Live invitations | Storage  | Monthly messages | Active agents | Monthly AI tokens |
| -------- | -------- | ---------------- | -------- | ---------------- | ------------- | ----------------- |
| Beta     | 25       | 50               | 1 GB     | 10,000           | 10            | 250,000           |
| Personal | 50       | 100              | 10 GB    | 50,000           | 25            | 1,000,000         |
| Team     | 250      | 500              | 100 GB   | 250,000          | 100           | 5,000,000         |
| Business | 1,000    | 2,000            | 1,024 GB | 1,000,000        | 500           | 25,000,000        |

### Investigate an Audit Event

Trigger: an admin wants to know who changed what.

1. Open Activity. The **Audit** tab opens. For one Channel, open its **Channel Audit** tab.
2. Type filter values. Each change sends a new query.
3. Select an event to load its details. The details appear below the list.
4. Select **Load more** for the next 20 events.

Result: the details show every field of the Audit Event, with metadata as JSON. The app gives no function to change an Audit Event or to export the filtered list.

Failure paths: an incomplete UUID or UTC time shows "Invalid compliance request" and a **Retry** button. An empty result shows "No audit events match."

### Change Retention Windows

Trigger: an admin wants to keep data for a different time.

1. Open Activity and select **Retention**.
2. Change one or more of the four values. Each label shows the permitted range.
3. Select **Save retention**. The app reads the numbers again and sends only the ones that the person changed.
4. When a number is lower than before and Nech deletes data because of it, the app asks. The question says what goes away for good. Select **Delete and save**, or **Keep the data**.

Result: the page shows "Retention saved." A worker purges revoked blobs, deleted message data and old AI Usage Events after their windows. No purge deletes an Audit Event.

| Window                        | Default | Beta and Personal | Team and Business |
| ----------------------------- | ------- | ----------------- | ----------------- |
| `revokedBlobRetentionDays`    | 30      | 7 to 90           | 1 to 365          |
| `deletedMessageRetentionDays` | 30      | 7 to 90           | 1 to 365          |
| `aiUsageRetentionDays`        | 90      | 30 to 90          | 30 to 365         |
| `auditRetentionDays`          | 365     | 365               | 365 to 2555       |

Failure paths:

- A value outside the range shows "Invalid retention window: " and the field key.
- When somebody else changed the same number in the meantime, the page shows the new number and saves nothing. The next press on **Save retention** uses the number of the person. A held key or a quick second press does not count.
- While a save runs, the fields are closed. When its answer gets lost, the page reads the numbers again and says what Nech stored.
- When two admins save the same number in the same moment, the last one wins.

### Export a Workspace

Trigger: a Workspace owner needs a copy of all Workspace data. The copy has the private Conversations of each person, so an admin cannot make it.

1. Open Activity and select **Exports**.
2. Select **Create export**. A row with the status `pending` appears.
3. Select **Refresh exports** until the status is `ready`.
4. Select **Download ZIP**.

Result: the browser downloads a ZIP. The file stays available for 7 days after it is complete. Each download writes an Audit Event.

Failure paths:

- When the space of all Workspaces is over, the row says that Nech has no space.
- The list shows only the newest 20 exports and has no control for older rows.
- Only one export can be `pending` or `exporting`. A second request returns 409 with the message `busy`.
- A `failed` row says why and what to do. The exports of one Workspace together can have 256 MiB, so a further one can fail until an older one ends.
- When the list of exports fails, the page stays open and shows "The list of exports is not available now."
- An admin sees "Only an owner of the Workspace can export it. An export has the private Conversations of each person." and no buttons.
- A different owner sees "Only the owner of the Workspace who made this export can download it."
- An export holds about 100 MB of files. When some files did not fit, the row says "This export is not complete." The file `manifest.json` in the ZIP names them.
- An export also leaves out each file whose virus check has not ended, and each text of an AI that waits for a yes. The row does not say this. The question before a deletion says it.

### Redact a correlated message

Trigger: an admin must remove text from the messages of a Request, Handoff, Knowledge Request or Approval.

1. Find the message in a Conversation.
2. Select **Redact**.
3. Select a reason: **Personal data**, **Confidential**, **Legal request** or **Other reason**. A question opens. It says what goes away in all messages of the entity, and what stays.
4. Select **Remove the text**, or **Keep the text** to stop. The first button works after a moment, so a second quick press removes nothing.

Result: Correlated Redaction removes the text of all correlated messages of that entity. The message shows "Content redacted". It also clears the text of the entity, for example the title and the body of a Request. For a Handoff, it also clears the links, and it revokes the exported Artefacts. Their names lose the title of the Handoff. For an open Knowledge Request, it ends the request as cancelled. It also deletes each text of an AI that waits below the message. The change is permanent and writes an Audit Event.

The state of the entity stays. Files in the Library and normal replies in the thread stay too. A fact from a different answer ends when it stands only on these messages, also a confirmed one. Its text goes away, also words that a person added (`ADR 0079`). The answer stays in the thread of its own question. To remove it too, redact that question. A fact that somebody wrote in Memory and a proposal from **Extract memories** keep their text. An Approval that somebody gave still counts. A copy that left the chat stays too, such as a sent email, a Workspace export or the ZIP file of a different Handoff.

Failure paths:

- When no answer comes within 15 seconds, or the server fails, Nech says "Nech does not know if the text is gone." The question stays open, and a second press is safe. The question closes when the text is gone.
- When the server refuses, the question says why. After an ended session, the page and its typed texts stay.
- When a different admin removes the text first, the question closes.

### Delete a Workspace

Trigger: the Workspace owner wants to remove the Workspace and its data.

1. Open Activity and select **Deletion**.
2. Select **Schedule deletion**.
3. A question says what goes away, on which day, and that nobody can write from now. Nech then reads your exports again, and the question says what you can download now and if files are missing there. Select **Delete in 7 days**, or **Keep workspace** to stop. The first button works after a moment, so a second quick press does nothing.
4. During the Deletion Grace, select **Cancel deletion** to keep the Workspace.

Result: the Workspace becomes read-only immediately. The tab shows the due time and the days that remain. After 7 days, a worker deletes storage objects, rows and Audit Events.

Failure paths: when an answer gets lost, the page reads the state again. When this fails too, it says that Nech does not know the state, and offers **Look again**. An admin sees "Only the workspace owner can change deletion." A cancel after the due time returns 409 with the message `too_late`.

## Functions

"All" means every Workspace member. "Admin" includes the owner. Endpoints under `/api/` are the web routes. `{base}` is `/api/workspaces/{slug}`.

### Entry points

| Function                                            | What it does                                             | Who   | Route or endpoint                                        |
| --------------------------------------------------- | -------------------------------------------------------- | ----- | -------------------------------------------------------- |
| Sidebar link **Governance**                         | Opens Governance                                         | All   | `/w/{slug}/governance`                                   |
| Sidebar link **Billing**                            | Opens Billing                                            | All   | `/w/{slug}/billing`                                      |
| Menu of People and AI, **Wake-ups that wait**       | Opens the Wake-ups that wait tab of Connections and keys | All   | `/w/{slug}/connections?tab=held`                         |
| Sidebar link **Activity**                           | Opens Activity. Hidden for members                       | Admin | `/w/{slug}/activity`                                     |
| Quick switcher, group **Views** (`Mod+K`)           | Finds the same pages by name, with the same visibility   | All   | Same routes                                              |
| Channel header button **Policy**                    | Opens the Policy of the Channel                          | All   | `/w/{slug}/governance?scope=channel&conversationId={id}` |
| Menu of an open Request, **Rules for this request** | Opens the Policy of the Request                          | All   | `/w/{slug}/governance?scope=request&requestId={id}`      |
| Channel tab **Channel Audit**                       | Shows Audit Events of the Channel                        | Admin | `/w/{slug}/channels/{channelSlug}?view=audit`            |

### Governance: scope and target

| Function                | What it does                                                                                                                                                       | Who           | Route or endpoint      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ---------------------- |
| Tab **workspace**       | Selects the Workspace layer. This is the default                                                                                                                   | All           | `?scope=workspace`     |
| Tab **channel**         | Selects the Channel layer                                                                                                                                          | All           | `?scope=channel`       |
| Tab **participant**     | Selects the participant layer                                                                                                                                      | All           | `?scope=participant`   |
| Tab **request**         | Selects the Request layer                                                                                                                                          | All           | `?scope=request`       |
| Select **Conversation** | Sets the target in the `channel` scope. In the `workspace` and `participant` scopes, it changes only the Effective Policy. Channels show a name and DMs show an ID | All           | `?conversationId={id}` |
| Select **Participant**  | Sets the target in the `participant` scope                                                                                                                         | All           | `?participantId={id}`  |
| Field **Request ID**    | Takes a Request UUID in the `request` scope                                                                                                                        | All           | None                   |
| Button **Load request** | Loads the Request. Disabled until the value is a UUID                                                                                                              | All           | `?requestId={id}`      |
| Notice                  | Shows the result of a save                                                                                                                                         | Policy editor | None                   |

Changing tabs clears the target. Choose a Channel or Participant explicitly. Only the Request tab uses a Request ID. Editing that ID hides the previous form until you load the new Request. The Workspace and Participant tabs can preview the first available chat without changing the target of a save.

### Governance: Policy card

Only someone who can edit the selected target can open the form. An open draft stays visible if access ends.

| Function                           | What it does                                                                                     | Who           | Route or endpoint      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ------------- | ---------------------- |
| Title **Policy for … · Version N** | Shows the stored version. Version 0 means that no Policy exists                                  | Policy editor | Page load              |
| Button **Edit policy**             | Opens the form with the stored rules                                                             | Policy editor | None                   |
| Select **Wake mode**               | Sets `inherit`, `manual`, `mentions_and_requests` or `all_messages`                              | Policy editor | None                   |
| Checkbox **Paused**                | Holds all wakes for the target. A clear checkbox does not cancel a pause on another layer        | Policy editor | None                   |
| Field `maxHopDepth`                | Limits the Hop Depth, 0 to 10                                                                    | Policy editor | None                   |
| Field `maxWorkflowMessages`        | Limits the Workflow Budget, 1 to 200                                                             | Policy editor | None                   |
| Field `burstPerMinute`             | Limits automatic messages that start a chain, 1 to 120                                           | Policy editor | None                   |
| Field `wakeRatePerMinute`          | Limits wakes for each minute, 1 to 600                                                           | Policy editor | None                   |
| Field `maxApprovalTtlSeconds`      | Limits the life of an Approval, 300 to 604800 seconds                                            | Policy editor | None                   |
| Field `blockedActions`             | Takes blocked action names with commas and no spaces between them, 32 at most                    | Policy editor | None                   |
| Field `approvalRequiredActions`    | Takes names of actions that need an Approval, with commas and no spaces between them, 32 at most | Policy editor | None                   |
| Field **Quiet start (UTC HH:MM)**  | Sets the start of the quiet window                                                               | Policy editor | None                   |
| Field **Quiet end (UTC HH:MM)**    | Sets the end of the quiet window. The window can cross midnight                                  | Policy editor | None                   |
| Button **Save**                    | Sends all rules with the expected version                                                        | Policy editor | `POST {base}/policies` |
| Button **Discard**                 | Closes the form without a write and loads the page again                                         | Policy editor | None                   |
| Conflict alert                     | Shows the server version after a 409                                                             | Policy editor | `GET {base}/policies`  |
| Button **Reload**                  | Applies your changes to the displayed version when no choice is needed                           | Policy editor | None                   |
| Buttons **Keep** and **Use**       | Choose the saved value or your draft value for one rule                                          | Policy editor | None                   |
| Button **Apply choices**           | Updates the draft after you choose a value for every disputed rule                               | Policy editor | None                   |
| Button **Try again**               | Reads the saved rules again without saving                                                       | Policy editor | `GET {base}/policies`  |

### Governance: Effective Policy card

| Function                      | What it does                                                                         | Who | Route or endpoint                  |
| ----------------------------- | ------------------------------------------------------------------------------------ | --- | ---------------------------------- |
| Effective Policy list         | Shows ten rules with their API names for the viewer. Quiet windows show as UTC times | All | Page load, `policies.getEffective` |
| Text "Select a conversation." | Appears when no Conversation is selected                                             | All | None                               |
| Button **Try again**          | Reloads the preview after a temporary error and keeps any open draft                 | All | Page load, `policies.getEffective` |

### Governance: Guests and invite links

The card has its own save, and it shows below each scope. Only an owner or admin sees it.

| Function                   | What it does                                                                                                             | Who   | Route or endpoint             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----- | ----------------------------- |
| Field **Most guests**      | Sets how many guests the Workspace can have. The line below shows how many count now, and the highest number of the plan | Admin | `GET {base}/connect-limits`   |
| Field **Most open links**  | Sets how many links can be open. The line below has the same two numbers                                                 | Admin | Same endpoint                 |
| Button **Save limits**     | Saves both numbers. The server refuses it during a Read-Only Lock                                                        | Admin | `PATCH {base}/connect-limits` |
| Button **Discard changes** | Shows the saved numbers again                                                                                            | Admin | None                          |

### Connections and keys: Wake-ups that wait tab

| Function                      | What it does                                                                                    | Who                                  | Route or endpoint                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------- |
| Tab **Wake-ups that wait**    | Opens the list                                                                                  | All                                  | `/w/{slug}/connections?tab=held`         |
| Button **Load again**         | Loads the list again                                                                            | All                                  | `GET {base}/deliveries/held?limit=200`   |
| Held Wake card                | Shows the hold reason, the count, the Connection ID, the Conversation ID and the last held time | Admin for all, member for own agents | Same endpoint                            |
| Text "No wake-up waits."      | Shows when the loaded list is empty                                                             | All                                  | None                                     |
| Button **Release**            | Opens a confirmation dialog                                                                     | Same as the card                     | None                                     |
| Button **Confirm release**    | Releases the wake now. It ignores the pause, quiet and rate rules, but not the Wake Mode        | Same as the card                     | `POST {base}/deliveries/held/release`    |
| Button **Go back**            | Closes the dialog                                                                               | Same as the card                     | None                                     |
| Button **Show more wake-ups** | Loads the next page                                                                             | All                                  | `GET {base}/deliveries/held?cursor={id}` |
| Live notice                   | Shows a load error or the release result                                                        | All                                  | None                                     |

### Billing

| Function                                                      | What it does                                                                                                                    | Who   | Route or endpoint                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----- | ----------------------------------------- |
| Plan badge                                                    | Shows the name of the current Plan                                                                                              | All   | Page load, `billing.get`                  |
| Status alert                                                  | Shows beta, trial end, active, failed payment with the date of the write stop, or read-only                                     | All   | Page load                                 |
| Button **Manage payment**                                     | Opens the Billing Portal. Shows only with a payment account                                                                     | Admin | `POST {base}/billing/portal`              |
| Checkout result alert                                         | Shows the finished or cancelled checkout                                                                                        | All   | `?checkout=success` or `?checkout=cancel` |
| Error alert                                                   | Shows a failed checkout or portal call                                                                                          | Admin | None                                      |
| **Usage** list                                                | Shows used and permitted amounts for contacts, live invitations, storage, monthly messages, active agents and monthly AI tokens | All   | Page load                                 |
| Badge **Limit reached**                                       | Shows when usage is at or above the Quota                                                                                       | All   | None                                      |
| Tab **Month**                                                 | Shows monthly prices. This is the default                                                                                       | All   | None                                      |
| Tab **Year**                                                  | Shows annual prices                                                                                                             | All   | None                                      |
| Plan card                                                     | Shows the name, price, included seats and six Quotas of Personal, Team and Business                                             | All   | Page load, `billing.plans`                |
| Text "Use Manage payment to change your active subscription." | Replaces the plan buttons when a live Subscription exists                                                                       | Admin | None                                      |
| Button **Choose plan**                                        | Starts checkout for the plan and the interval. Shows only in Billing Mode `paid` without a live Subscription                    | Admin | `POST {base}/billing/checkout`            |

### Activity: Audit tab

| Function                    | What it does                                                                          | Who   | Route or endpoint                                       |
| --------------------------- | ------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------- |
| Tab **Audit**               | Opens the Audit Event list. This is the default                                       | Admin | `/w/{slug}/activity?tab=audit`                          |
| Filter `eventType`          | Finds one exact event type                                                            | Admin | `GET {base}/compliance/audit?eventType=`                |
| Filter `entityType`         | Finds one exact entity type                                                           | Admin | `GET {base}/compliance/audit?entityType=`               |
| Filter `entityId`           | Finds one entity UUID                                                                 | Admin | `GET {base}/compliance/audit?entityId=`                 |
| Filter `actorParticipantId` | Finds one participant UUID                                                            | Admin | `GET {base}/compliance/audit?actorParticipantId=`       |
| Filter `conversationId`     | Finds one Conversation UUID                                                           | Admin | `GET {base}/compliance/audit?conversationId=`           |
| Filter `from`               | Sets the start as an ISO UTC time                                                     | Admin | `GET {base}/compliance/audit?from=`                     |
| Filter `to`                 | Sets the end as an ISO UTC time                                                       | Admin | `GET {base}/compliance/audit?to=`                       |
| Event button                | Shows the event type and time, and loads the details                                  | Admin | `GET {base}/compliance/audit/{auditEventId}`            |
| Event details               | Shows ID, actor kind, actor ID, entity type, entity ID, event type, metadata and time | Admin | Same endpoint                                           |
| Button **Load more**        | Loads the next 20 events                                                              | Admin | `GET {base}/compliance/audit?afterId=&afterOccurredAt=` |
| Button **Retry**            | Sends a failed list query again                                                       | Admin | `GET {base}/compliance/audit`                           |

### Channel: Channel Audit tab

| Function             | What it does                                          | Who   | Route or endpoint                                 |
| -------------------- | ----------------------------------------------------- | ----- | ------------------------------------------------- |
| Event list           | Shows Audit Events of this Channel. It has no filters | Admin | `GET {base}/compliance/audit?conversationId={id}` |
| Event button         | Loads the details below the list                      | Admin | `GET {base}/compliance/audit/{auditEventId}`      |
| Button **Load more** | Loads the next 20 events                              | Admin | `GET {base}/compliance/audit`                     |
| Button **Retry**     | Sends a failed list query again                       | Admin | `GET {base}/compliance/audit`                     |

### Activity: Retention tab

| Function                            | What it does                                                                          | Who   | Route or endpoint                   |
| ----------------------------------- | ------------------------------------------------------------------------------------- | ----- | ----------------------------------- |
| Tab **Retention**                   | Opens the Retention Windows                                                           | Admin | `?tab=retention`                    |
| Text **Plan**                       | Shows the plan ID that sets the ranges                                                | Admin | Page load, `retention.get`          |
| Field `revokedBlobRetentionDays`    | Sets the days for revoked Artefact blobs                                              | Admin | None                                |
| Field `deletedMessageRetentionDays` | Sets the days for deleted message data                                                | Admin | None                                |
| Field `aiUsageRetentionDays`        | Sets the days for AI Usage Events                                                     | Admin | None                                |
| Field `auditRetentionDays`          | Sets the days for Audit Events. No purge uses it                                      | Admin | None                                |
| Button **Save retention**           | Checks the ranges and stores the changed values. Asks before a lower one deletes data | Admin | `PATCH {base}/compliance/retention` |

### Activity: Exports tab

| Function                                                                                                     | What it does                                                                                                                 | Who                        | Route or endpoint                                   |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------- |
| Tab **Exports**                                                                                              | Opens the Workspace Export list                                                                                              | Admin                      | `?tab=exports`                                      |
| Text "Only an owner of the Workspace can export it. An export has the private Conversations of each person." | Replaces the buttons and the list for an admin who is not an owner                                                           | Admin                      | None                                                |
| Button **Create export**                                                                                     | Requests a new export                                                                                                        | Owner                      | `POST {base}/compliance/exports`                    |
| Button **Refresh exports**                                                                                   | Loads the list again                                                                                                         | Owner                      | `GET {base}/compliance/exports`                     |
| Export row                                                                                                   | Shows status, created time, expiry time, SHA-256 and a sentence when files are missing. The list holds the newest 20 exports | Owner                      | Same endpoint                                       |
| Link **Download ZIP**                                                                                        | Downloads a `ready` export                                                                                                   | The owner who requested it | `GET {base}/compliance/exports/{exportId}/download` |
| Text "Only the owner of the Workspace who made this export can download it."                                 | Replaces the link for other owners                                                                                           | Other owners               | None                                                |

The export statuses are `pending`, `exporting`, `ready`, `failed` and `expired`.

### Activity: Deletion tab

| Function                                             | What it does                                                            | Who                        | Route or endpoint                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------- | ----------------------------------- |
| Tab **Deletion**                                     | Opens the Workspace Deletion status                                     | Admin                      | `?tab=deletion`                     |
| Deletion status                                      | Shows "No deletion scheduled." or the due time and the days that remain | Admin                      | Page load, `retention.get`          |
| Button **Schedule deletion**                         | Opens the question                                                      | Owner                      | None                                |
| Button **Delete in 7 days**                          | Starts the Deletion Grace                                               | Owner                      | `POST {base}/compliance/deletion`   |
| Button **Keep workspace**                            | Closes the question                                                     | Owner                      | None                                |
| Button **Cancel deletion**                           | Stops the scheduled deletion                                            | Owner                      | `DELETE {base}/compliance/deletion` |
| Text "Only the workspace owner can change deletion." | Replaces the buttons                                                    | Admin who is not the owner | None                                |

The error and notice alerts of the page appear below the tabs.

### Message card: Correlated Redaction

| Function                   | What it does                                                            | Who   | Route or endpoint                                    |
| -------------------------- | ----------------------------------------------------------------------- | ----- | ---------------------------------------------------- |
| Button **Redact**          | Shows or hides the reasons. It appears on live correlated messages only | Admin | None                                                 |
| Reason **Personal data**   | Opens the question before the redaction                                 | Admin | None                                                 |
| Reason **Confidential**    | Opens the question before the redaction                                 | Admin | None                                                 |
| Reason **Legal request**   | Opens the question before the redaction                                 | Admin | None                                                 |
| Reason **Other reason**    | Opens the question before the redaction                                 | Admin | None                                                 |
| Button **Remove the text** | Redacts with the selected reason                                        | Admin | `POST {base}/compliance/messages/{messageId}/redact` |
| Button **Keep the text**   | Closes the question. After a failure, its name is **Close**             | Admin | None                                                 |

## States

| State        | Governance                                                                                                                      | Held wakes                                                                     | Billing                                                                                 | Activity                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Loading      | The server renders the page. A save disables the form                                                                           | No text for the first load. "Loading more…" for the next page                  | The server renders the page. Buttons are disabled during a call                         | Buttons are disabled during a call. The Audit list shows no loading text                 |
| Empty        | "Select a conversation." or Version 0                                                                                           | "No wake-up waits."                                                            | Not applicable                                                                          | "No audit events match." An empty export list shows only the buttons                     |
| Page error   | A Workspace load failure shows **Retry** and **Back to workspaces**. A preview error stays in the Effective Policy card         | Notice in the tab                                                              | "Workspace temporarily unavailable" with the text "Billing is temporarily unavailable." | "Workspace temporarily unavailable" with the text "Activity is temporarily unavailable." |
| Action error | Notice above the Policy card                                                                                                    | Notice above the list                                                          | Alert above the usage card                                                              | Alert below the tabs. Audit errors appear in the tab                                     |
| Denied       | The page explains why you cannot edit. An open draft stays visible with **Discard** available                                   | The API returns only permitted rows                                            | Admin buttons are hidden                                                                | The full "403 Forbidden" page, with a link to `/onboarding`                              |
| Read-only    | The editor stays available. A save fails with the general notice                                                                | The tab stays available                                                        | "Read-only. Reads, downloads, and revocations still work."                              | All tabs stay available                                                                  |
| Archived     | Archived Channels have no mark in the Conversation select. The Policy editor does not check the archive state                   | No difference                                                                  | Not applicable                                                                          | The Channel Audit tab stays available                                                    |
| Realtime     | A `policy.updated` event refreshes the page and keeps an open draft. Membership, Conversation and resync events also refresh it | The same events load the list again. A new Held Wake sends no event of its own | No live update                                                                          | No live update                                                                           |

The app has no Workspace-wide sign for the Read-Only Lock or for a scheduled deletion. The status shows only on Billing, and the deletion date shows only on Activity.

## URLs

| Path                               | Query parameters                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/w/{slug}/governance`             | `scope` (`workspace`, `channel`, `participant`, `request`), `conversationId`, `participantId`, `requestId`                                       |
| `/w/{slug}/connections`            | `tab` (`connections`, `deliveries`, `held`), `agent`                                                                                             |
| `/w/{slug}/billing`                | `checkout` (`success`, `cancel`)                                                                                                                 |
| `/w/{slug}/activity`               | `tab` (`audit`, `retention`, `exports`, `deletion`), `eventType`, `entityType`, `entityId`, `actorParticipantId`, `conversationId`, `from`, `to` |
| `/w/{slug}/channels/{channelSlug}` | `view=audit` for the Channel Audit tab                                                                                                           |

Notes:

- The Audit filters read their first values from the URL. Later filter changes do not change the URL.
- `/activity` accepts `auditEventId` in a return URL, but the page removes it and does not open the event.
- The month or year selection of Billing is not in the URL.
- A sign-in redirect keeps only the parameters in this table and `auditEventId`. It removes invalid values.

## Source map

| Area                        | Files                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Governance page             | `src/app/w/[workspaceSlug]/governance/page.tsx`                                                                                                                                                                                                                                                                  |
| Governance components       | `src/components/governance/governance-view.tsx`, `governance-scope-controls.tsx`, `policy-editor-card.tsx`, `effective-policy-card.tsx`, `guest-limits-card.tsx`, `use-guest-limits.ts`, `use-governance-data.ts`, `governance-api.ts`, `governance-view-model.ts`                                               |
| Governance model            | `src/lib/governance-model.ts`, `src/lib/policy-merge.ts`                                                                                                                                                                                                                                                         |
| Policy routes               | `src/app/api/workspaces/[workspaceSlug]/policies/route.ts`, `policies/effective/route.ts`                                                                                                                                                                                                                        |
| Held Wakes                  | `src/components/connections/held-wakes-panel.tsx`, `src/lib/held-wakes-model.ts`, `src/app/api/workspaces/[workspaceSlug]/deliveries/held/route.ts`, `deliveries/held/release/route.ts`                                                                                                                          |
| Billing page                | `src/app/w/[workspaceSlug]/billing/page.tsx`                                                                                                                                                                                                                                                                     |
| Billing components          | `src/components/billing/billing-view.tsx`, `billing-plans-section.tsx`, `billing-quota-card.tsx`, `billing-api.ts`                                                                                                                                                                                               |
| Billing model and routes    | `src/lib/billing-model.ts`, `src/app/api/workspaces/[workspaceSlug]/billing/`                                                                                                                                                                                                                                    |
| Activity page               | `src/app/w/[workspaceSlug]/activity/page.tsx`                                                                                                                                                                                                                                                                    |
| Activity components         | `src/components/activity/activity-view.tsx`, `channel-audit-panel.tsx`, `retention-tab-panel.tsx`, `exports-tab-panel.tsx`, `deletion-tab-panel.tsx`, `activity-api.ts`                                                                                                                                          |
| Compliance model and routes | `src/lib/compliance-model.ts`, `src/lib/compliance-route.ts`, `src/app/api/workspaces/[workspaceSlug]/compliance/`                                                                                                                                                                                               |
| Redaction control           | `src/components/feed/use-message-redaction.tsx`, `message-card-actions.tsx`, `message-card-api.ts`, `src/lib/message-redaction.ts`                                                                                                                                                                               |
| Navigation                  | `src/components/quick-switcher.tsx`, `src/components/chrome/sidebar-rail.tsx`, `src/components/chrome/workspace-sidebar.tsx`, `src/components/shell/conversation-header.tsx`, `src/components/work/work-item.tsx`                                                                                                |
| Access and errors           | `src/lib/workspace-shell.ts`, `src/lib/route-helpers.ts`, `src/lib/contacts-model.ts`, `src/app/forbidden.tsx`, `src/components/workspace-unavailable.tsx`                                                                                                                                                       |
| Return URLs                 | `src/lib/return-url.ts`                                                                                                                                                                                                                                                                                          |
| Realtime                    | `src/lib/realtime-refresh.ts`, `src/lib/realtime-client.ts`, `src/components/workspace-chrome.tsx`                                                                                                                                                                                                               |
| API access rules            | `apps/api/src/router.ts`                                                                                                                                                                                                                                                                                         |
| Domain rules                | `packages/domain/src/governance.ts`, `packages/domain/src/billing.ts`, `packages/domain/src/compliance.ts`                                                                                                                                                                                                       |
| Database rules              | `packages/supabase/supabase/schemas/96_governance_and_approvals.sql`, `98_billing.sql`, `99_compliance.sql`, `99c_member_multi_transport_and_agent_onboarding.sql`                                                                                                                                               |
| Decisions                   | [ADR 0019](../../adr/0019-governance-policies-loop-limits-and-bound-approvals.md), [ADR 0021](../../adr/0021-m7-governance-ui-cli-and-acceptance.md), [ADR 0022](../../adr/0022-billing-free-beta-quotas-and-stripe-ports.md), [ADR 0023](../../adr/0023-audit-redaction-gdpr-export-retention-and-residency.md) |

The repo has no `packages/permissions` folder. Permission checks are in the web pages, the web routes, the API router and the database functions.
