# 0047. Only a Workspace owner exports a Workspace

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0023 D4

## Context

A Workspace Export holds the Messages of each Conversation, also of private Channels and direct messages.
`ADR 0023 D4` let an owner and an admin make and download an export.
`ADR 0026` says that an admin gets no automatic access to the private Conversations of other people.
`ADR 0044` applied this rule to the AI of other people. The export still gave a wider right to an admin.

## Decisions

### D1. Only a person with the role `owner` makes, lists and downloads an export

`create_workspace_export_in_tx`, `list_workspace_exports_in_tx` and `resolve_workspace_export_download_in_tx` ask `private.is_workspace_owner`.
Workspace Deletion uses the same function. When a Workspace has more than one owner, each of them has this right.
An owner sees the exports of the other owners, and downloads only an export that they made.

An admin gets the outcome `forbidden`, which gives `403`. The text says who can do it, and the refusal stores nothing. The API document names only the owner for these doors.
An admin also loses the exports that they made before this change.

### D2. An admin keeps the other tabs of Activity

An admin reads Audit Events, changes Retention Windows and redacts a correlated Message.
The Activity page loads the exports only for an owner. For an admin, the tab Exports says who can export.
When the list of exports is refused or fails for an owner, the page stays open and says that the list is not available.
An admin still sees in the Audit Events who requested or downloaded an export. An Audit Event has no content of the export.

## Domain and effects

Terms. Workspace, Workspace Export, Audit Event, Retention Window, Participant, Conversation

None. This record changes who can call three functions of `ADR 0023`. `formal/WorkspaceExport.tla` holds the model of the rule.

## Consequences

- An admin who needs a copy of the Workspace asks an owner.
- Today no function gives a second person the role `owner`. When the only owner is gone, only an operator can make an export possible again. Workspace Deletion has the same limit.
- An export that an admin requested before the change still completes and expires after 7 days. Nobody downloads it, unless that person becomes an owner.
- While such an export is live, an owner gets `409` with `busy`, as with each second export.
- The migration replaces three functions. It adds no table, role or grant, and it changes no row.
- A rollback of the API or the web app needs no change of the database. The old page shows an error to an admin, and the old API answers `403`.

## Alternatives considered

- Leave private Conversations out of the export of an admin. Rejected because a data controller needs one complete copy, and two kinds of export need two proofs.
- Let an admin export with the approval of an owner. Rejected because the owner can make the export with less work.
- Send a Message to each owner about an export of an admin. Rejected because the admin still reads the private Conversations.
