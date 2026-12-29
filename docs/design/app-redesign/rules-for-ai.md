# Rules for AI

Invoices often arrive in #orders at night. Maya wants each message to appear in the chat at once. She wants the AI to wait until morning. As the channel owner, she opens **Policy** in #orders and sets quiet hours from 22:00 to 06:00 UTC.

This design covers the move from Governance to Settings. The [Governance workflows](../../product/workflows/governance-and-admin.md) describe the current page. Update them as each new control ships.

## Start with the answer

The Settings list has four groups.

| Group            | What appears                                                      | Who sees it                                                                                          |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| You              | Personal email and Telegram, theme, and the key to send a message | Each member                                                                                          |
| Rules for AI     | What wakes an AI and what it can send                             | Each member. The target determines who can edit.                                                     |
| Workspace        | Plan and use, guest limits, shared email and Telegram settings    | Each member sees the plan and usage. Only the owner and admins see guest limits and shared settings. |
| History and data | Activity, retention, export, and deletion                         | The owner and admins see activity and retention. Only the owner sees export and deletion.            |

Show the Workspace name above **Rules for AI**. The first row names the target. A link from a channel or request selects that item. For a Workspace, person or AI, a separate control chooses the chat for a preview. A channel or request always uses its own chat.

| In the list                                  | In the open pane                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Rules for **#orders**                        | Rules for **#orders**                                                                                                           |
| Quiet hours run from **22:00 to 06:00 UTC**. | Repeat the sentence. Show both time fields and explain that 06:00 is the following morning.                                     |
| The longest chain has **3 automatic steps**. | An AI asks for an invoice. A second AI replies with it. The first AI asks for approval. Show the saved number beside the field. |
| **What applies to me in #orders**            | Show the combined rules for the reader in this chat. Give this view its own heading.                                            |

The saved value belongs to the selected target. The preview belongs to the signed-in person. If Maya selects an AI, keep the AI's name and handle above its saved rules. Never label Maya's preview as the AI's result. The [effective policy read](../../../packages/db/src/governance.ts) takes a chat and an optional request. It has no argument for another person or AI.

## Open the right rules

| Starting point                               | What opens                                       | What must stay true                                                                                             |
| -------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Settings or Quick switch                     | Rules for the current Workspace                  | Search also finds Governance, Policy, wake, hop, chain, and quiet hours.                                        |
| **Policy** in a channel                      | Rules for that channel                           | Keep the channel ID from the link. A DM can be a preview but has no channel rules of its own.                   |
| **Rules for this request** in Work           | The request and the chat that contains it        | Resolve the chat from the request. Ignore an unrelated chat in the link.                                        |
| **Choose a person or AI**                    | A picker with names and handles                  | Require a choice. Two people with the same name keep distinct rows. A list refresh cannot change the selection. |
| An old link, including a return from sign-in | The same target and preview when still available | A missing target leaves the picker usable. Never offer a replacement target for an open draft.                  |

Use the proposed address `/w/{slug}/settings?open=rules` and the existing `scope`, `conversationId`, `participantId`, and `requestId` parameters. A separate `rule` selects the open pane. Keep the old Governance links until their replacements survive [return from sign-in](../../../apps/app/src/lib/return-url.ts). Keep typed values and choices out of the URL.

An explicit channel, person, AI, or request scope with no valid selection opens a picker. Only the request scope reads a request ID. A missing item, an unreadable item, and a failed read all leave the other destinations available. A temporary failure offers **Try again**.

## Who can see and change a value

| Target       | Can read                                                           | Can change                                                                                  |
| ------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Workspace    | Members                                                            | Workspace owner or admin                                                                    |
| Person or AI | The selected participant and Workspace admins, including the owner | Workspace owner or admin                                                                    |
| Channel      | Members of that channel                                            | Channel owner. A Workspace owner or admin can also manage a public channel.                 |
| Request      | People who can read the request                                    | The manager of its channel. In a DM, a Workspace owner or admin with access to the request. |

The picker lists only the reader's channels. In a private channel, the Workspace role alone gives no right to change a rule. A member who owns an AI has no special access to its individual rules. See [who can manage a channel](../../../packages/supabase/supabase/schemas/30_workspace_communication.sql), [who can read a rule](../../../packages/supabase/supabase/schemas/96_governance_and_approvals.sql), and [who can save](../../../packages/supabase/supabase/schemas/99r_channel_policy.sql).

In read-only mode, a person can open a row to see an example and who can change it. Leave out the edit fields and **Save**. If an edit is already open when permission ends, keep the draft with its explanation and **Discard**. A missing result for a target the person cannot read tells us nothing about its settings.

## Write each value as a sentence

Use the accent colour and bold type for each value. Keep the whole sentence in the accessible name. Each row describes one target. Reserve the combined result for the preview.

| Rule                            | Example row                                             | What the pane explains                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wakeMode`                      | **Mentions and requests** can wake an AI.               | Offer **Nothing**, **Mentions and requests**, or **Each message**. The middle choice includes direct messages, replies to the AI, replies in a thread it started, and work that involves it. A sender never wakes itself. |
| `paused`                        | New wake-ups **wait**.                                  | Show **Hold wake-ups** or **Resume wake-ups**. Where a hold affects people, the row also says "You will miss email and Telegram notices during the hold."                                                                 |
| `quietWindow` or `quietWindows` | Quiet hours run from **22:00 to 06:00 UTC**.            | Two times make one rule. Allow midnight crossings. Equal or incomplete times need a field error. Offer **Remove quiet hours**. With no window, say "No quiet hours set here."                                             |
| `maxHopDepth`                   | The longest chain has **3 automatic steps**.            | Allow 0 to 10. At zero say "An AI cannot start an automatic step here." A person can still write.                                                                                                                         |
| `maxWorkflowMessages`           | One task allows **20 automatic messages**.              | Allow 1 to 200. An automatic update can count as a message without adding a step to the chain.                                                                                                                            |
| `burstPerMinute`                | An AI can start work **30 times a minute** in one chat. | Allow 1 to 120. This rate applies to new starts by one sender in one chat. Replies to an earlier message use the other limits.                                                                                            |
| `wakeRatePerMinute`             | Each connection allows **10 wake-ups a minute**.        | Allow 1 to 600 or **No limit here**. Extra wake-ups wait. The rate applies across chats for that connection.                                                                                                              |
| `maxApprovalTtlSeconds`         | An approval can last **up to 7 days**.                  | Allow 300 to 604800 seconds. Show minutes, hours, or days when exact. Preserve every second of an existing value when another rule changes.                                                                               |
| `blockedActions`                | Nech refuses approvals for **2 actions**.               | Show the names. Allow up to 32 actions. Explain that this prevents approval through Nech. It gives no guarantee about what another service can do.                                                                        |
| `approvalRequiredActions`       | No row                                                  | Keep existing values on every save. The server stores the list but does not require approval when an AI takes one of these actions.                                                                                       |

Use singular forms for one step, one message, one wake-up, and one action. Show an explicit zero as zero. After a successful read, distinguish a default from a value somebody saved. While the page waits for a result, show the target and a progress indicator. Never present defaults as the result of a failed read.

- With no Workspace value, say "The default is **3 automatic steps**." The other Workspace defaults are 20 automatic messages and 30 starts per minute. The default wake mode allows each message. A channel defaults to mentions and requests. A DM has no channel rules.
- With no step limit on #orders, say "**No step limit** set here." The Workspace limit still applies. **Remove this limit** clears only the local value. Never fill an empty field with the preview value on save.
- The system caps an approval at 7 days. If the requester leaves out the duration, Nech uses 24 hours or the applicable limit, whichever is shorter. Show the cap separately from the actual expiry of an approval.

[The domain rules](../../../packages/domain/src/governance.ts) give the ranges. [ADR 0019 D2](../../adr/0019-governance-policies-loop-limits-and-bound-approvals.md) explains how the limits interact. The lowest numeric limit and the strictest wake mode win. One hold suffices. Every quiet window and every blocked action applies. If the Workspace sets three steps and #orders sets two, Maya sees three in the Workspace row and two in her #orders preview.

Show a warning before Maya shortens the time limit or blocks an action.

> An AI may lose the right to use an approval it already has.

An [approval check](../../../packages/domain/src/approvals.ts) compares the original lifetime and action with the rules at the time of use. For example, a new limit of one hour can prevent use of a two-hour approval even with ten minutes left. The edit leaves the original decision intact (ADR 0019 D6).

## A hold, quiet hours, and silence do different things

At 23:15 UTC an invoice arrives in #orders and mentions the AI. The team can read it at once. **Quiet hours** hold the wake-up until 06:00 UTC. Several messages in the same chat can produce one wake-up for a connection. Other limits can still delay it after 06:00.

For a Workspace hold, ask "Hold wake-ups for Northwind Studio?" Explain "New wake-ups will wait. People will miss email and Telegram notices during the hold. Nech won't send those notices later." Offer **Hold wake-ups** and **Cancel**. An AI already at work can still send messages.

**Nothing** skips new automatic wake-ups. Where this affects people, say "Nech will skip email and Telegram notices too. They won't arrive later." A rule for one AI leaves the notices of other people alone.

The [notice rules](../../../packages/supabase/supabase/schemas/97_adapters.sql) can defer email and Telegram notices during quiet hours. A notice expires after 24 hours. Link **Waiting to send** to the existing view in Connections and keys. The Workspace owner, an admin or the AI's owner can [release a wake-up early](../../adr/0049-the-owner-of-a-private-channel-decides-its-policy.md). The wake mode must still allow it. This cannot restore a missed notice.

An [MCP event subscription](../../../packages/supabase/supabase/schemas/99a_mcp_events.sql) works differently. It ignores the wake mode. A hold or quiet hours can cause it to drop an event. Never promise that all integrations will stop or that every event will arrive later.

## Save one rule

1. Maya opens the chain limit for #orders. The pane shows the target, the saved value of 3, and an example. She enters 2. The list keeps the saved value while she edits.
2. **Save** sends the complete set of rules for #orders with the version Maya saw. Use version 0 for the first save after a successful read found no rules for this target. Preserve every other field, including settings with no visible row. Keep focus and ignore another press until the server replies.
3. If somebody changed quiet hours, **Reload** keeps those hours and adds Maya's 2 to the draft. A change both people made identically needs no choice.
4. If somebody changed the limit to 1, the pane shows **Keep 1** and **Use 2** together. Neither starts selected. Keep both in place. **Apply choices** updates the draft. It sends nothing.
5. Maya reviews the result and presses **Save**. If someone changed the rules again, compare again. On success, use the returned rules and version at once. Refresh the preview separately.

Reuse the [comparison](../../../apps/app/src/lib/policy-merge.ts) and [editor state](../../../apps/app/src/lib/governance-model.ts) from [ADR 0021 D6](../../adr/0021-m7-governance-ui-cli-and-acceptance.md). A live update can change the list. The open draft keeps its original version and any question Maya still needs to answer. The server does not say who changed a rule or when.

| When something goes wrong               | What Maya sees and can do                                                                                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A read fails during a comparison        | Keep the draft and offer **Try again**. Even a double press makes just one read. It sends no write.                                                                    |
| The server refuses a save               | Keep Save unavailable until a read started after the refusal finishes and confirms access. An earlier response cannot unlock the form. **Discard** stays available.    |
| The answer to a save is lost            | "Nech could not confirm the change." Read the saved version again. Show the current value, preserve a differing draft, and never replay the write automatically.       |
| A preview chat disappears               | Explain that the preview is unavailable. A Workspace or person rule stays editable if the reader can still change it. A channel or request needs its own access check. |
| A different target opens during an edit | Keep the proposed target separate. Let Maya continue editing or discard before switching. Never carry the value to another target.                                     |

## Use the same controls on a phone

Use [ListPage](../../../packages/ui/src/components/list-page.tsx), groups, and [SidePane](../../../packages/ui/src/components/side-pane.tsx) through `@nech/ui`. The [standard list row](../../../packages/ui/src/components/list-row.tsx) truncates its title. Use a full-width [Button](../../../packages/ui/src/components/button.tsx) with `h-auto whitespace-normal` so the sentence can wrap. Keep one focus stop per row. The chevron is decorative.

Below 40 rem of page width the pane takes the page. From 40 to under 60 rem it covers part of the list. At 60 rem and above the list and pane sit side by side. Repeat the full sentence as the pane title. Put the primary action in the footer and keep **Discard** separate. In a short viewport the footer scrolls with the content.

When Maya opens a row, move focus to the pane heading. Back and Escape return to the same row and scroll position. A direct link needs a way back to the list even without a previous history entry. On an invalid entry, link the error to its field and focus the first error. Announce a save or a change in access once.

Keep a draft in this tab when the pane closes. Mark the row **Unsaved changes** and reopen the same draft on the next press. Before a change of rule, page or account, let Maya return to the draft or discard it. Keep it out of browser storage. A full reload or a lost session can still end the draft.

[Vercel Board and Linear](../../research/app-redesign/vercel-and-linear.md) keep the list in view beside the details. [Midday and Ramp Glass](../../research/app-redesign/midday-and-ramp-glass.md) show how to keep a list concise and give a draft its own review step. Here, Maya can read the saved sentence, compare two values and decide when to save.

## Checks before replacing the old editor

- At 390 and 1440 px in both themes, read a long handle, a zero limit, a one-step limit, and an overnight window. At 320 px and at 400% zoom, every sentence must fit and every action must remain reachable.
- Start from each old link and repeat after sign-in. Try two AIs with the same name, a request in a private channel, and an unavailable target. Compare the saved ID and version with the original target.
- Use only the keyboard. Open, compare, change a choice, apply, and return. On a phone, tap **Use 2** twice. The second tap must never select a different value or save the draft.
- Run the delayed read, repeated refusal, and failed retry cases from the [Rules browser tests](../../../apps/app/e2e/rules-keep-target.spec.ts) and [editor tests](../../../apps/app/tests/rules-page.test.tsx). Count writes. A read or a choice cannot submit the form.
- Run the [UI SDK gate](../../../tooling/ui-sdk.ts). Measure contrast and touch targets in both themes. Follow focus through a failed save and a retry. Compare the saved values in a second session after each change.
