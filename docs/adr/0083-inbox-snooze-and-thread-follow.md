# 0083. Inbox snooze and thread follow

Status: Accepted
Date: 2026-12-31
Amends: 0005, 0009, 0081

## Context

A Participant may want to come back to a Thread tomorrow, or read only
replies that mention them. Neither choice should change what anyone else sees.

## Decisions

### D1. Keep one private preference per Participant and Thread

A missing row means following with no snooze. A Participant needs
`messages:read` to change their own settings. Lock the credential, identity,
Conversation, membership and root Message in the same order as for labels.
Check current membership, history and file access again under the lock.
Reject deleted or redacted roots and refuse a reply as a target.

Only the caller's row can join the root in `messages.listThread`. Forced row
security also checks the visible root. An owner cannot inspect a colleague's
preferences. The deletion worker counts and deletes rows with their Workspace.

### D2. Evaluate snooze in the inbox snapshot

The client chooses a UTC deadline between one minute and 30 days ahead.
Allow ten seconds for the request to reach the runtime and five more for
the database to take its locks. The runtime requires at least 50 seconds
left and PostgreSQL requires 45. Both enforce the 30-day maximum and
keep the original deadline.

Store the deadline and the last visible live sequence.
A later visible reply from another Participant ends the
snooze for the Thread. A reply by the caller leaves the deadline in place.
Compute this in the read snapshot so that a hidden reply reveals nothing.
If the only later reply disappears, the original snooze can apply again
until its deadline. Wake now clears both fields.

Apply the filter before the page limit. An empty wait with a cursor checks
again at the nearest deadline or when the listener wakes. Without a cursor,
wait starts at the latest item as before. A deadline creates no new item.
A reader that advanced past a hidden item can read it with an earlier
cursor or open the Thread. Use a separate cursor for `snoozedOnly`.

### D3. Preserve mentions and restore following on reply

Mute hides replies unless the current Participant appears in the Message's
mentions. It leaves the root visible. Posting a reply restores following in
the same transaction. Follow and mute preserve the snooze. A new mention
from someone else both ends the snooze and passes through mute.

## Consequences

The additive migration runs before the API. Existing SQL signatures and
write-once read times stay intact. Changing a preference creates no Message
revision, delivery, notification or outbox event. Rolling back the app and
API leaves the rows in place and older readers ignore them.
