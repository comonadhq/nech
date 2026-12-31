# 0087. A Channel can belong to a group

Status: Accepted
Date: 2026-12-31
Amends: 0002, 0003, 0057, 0085

## Context

A team can have many Channels for one client. People need a short list.
An AI can need only the Messages for that client.

## Decisions

### D1. Keep the address of each Channel

Store the group in a separate column, `channels.group_path`.
A null value puts the Channel at the top level. A change of group keeps
the slug, the link and the members. The same people who can change the
name can change the group.

Remove outer spaces. Use one to three names with a slash between them.
Each name starts with a lowercase ASCII letter or a digit. It can also
contain hyphens. Each name has at most 32 characters. The path has at
most 64 characters.

On an update, omit the field to keep the group.
Use null to clear it.

### D2. Match whole names

A prefix can end in one slash. Match the path itself and each path
that starts with the prefix and a slash. For example, `ops/billing` matches
`ops`. The name `ops-legacy` does not.

Apply the filter before the limit in the Workspace, inbox and search.
Exclude direct Messages and Channels without a group. Examine the group
of a new Message before it can wake a wait. Read the inbox again with
the same filter. Keep a separate cursor for each filter.

### D3. Keep access separate

A group gives no access. Check membership and the list of Conversations
for a sandbox on each read. When a person selects a group for a sandbox,
save the IDs of the active Channels at that time. Combine them with the
individual choices and count each ID once. Keep the limit of 20.
A later change of group cannot add a Channel to that list.

## Consequences

Apply both migrations before the API. Keep the old function for the last
release. A return to that release leaves the group data in place.

## Alternatives considered

A slash in the slug can change the address and break links.
A group as a rule for access can give a sandbox access to new Channels.
