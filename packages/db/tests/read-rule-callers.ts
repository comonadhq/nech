import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";

export const CLAIMS = [
  "workspace_id",
  "participant_id",
  "principal_kind",
  "user_id",
  "credential_id",
  "connection_id",
  "contact_id",
  "auth_mode",
] as const;
export type Claim = (typeof CLAIMS)[number];
export type Caller = Readonly<Partial<Record<Claim, string>>>;

export const APPROVAL = "general: approval";
export const ARCHIVED = "archived: root";
export const DIRECT = "direct: root";
export const GROUP = "group: root";

const WINDOW_FLOOR = 3;

export async function buildWorkspace(
  admin: Sql | TransactionSql,
  readScopes: readonly string[] = ["messages:read"],
) {
  const ws = randomUUID();
  const labels = new Map<string, string>();
  const sequences = new Map<string, number>();
  await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`read-${ws.slice(0, 8)}`}, 'Read rule')`;

  async function person(handle: string, extra: object = {}) {
    const id = randomUUID();
    const user = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "human", role: "member", user_id: user, display_name: handle, handle, ...extra })}`;
    return {
      id,
      caller: {
        workspace_id: ws,
        participant_id: id,
        principal_kind: "human",
        user_id: user,
        auth_mode: "supabase-jwt",
      } satisfies Caller,
    };
  }

  const alice = await person("alice", { role: "admin" });
  const bob = await person("bob");

  async function program(
    kind: "agent" | "service",
    handle: string,
    scopes: string[],
    options: { readonly expired?: true; readonly disconnected?: true } = {},
  ) {
    const id = randomUUID();
    const connection = randomUUID();
    const credential = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind, role: "member", display_name: handle, handle, owner_participant_id: alice.id })}`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, revoked_at)
      values (${connection}, ${ws}, ${id}, 'mcp', 'codex', ${options.disconnected ? "revoked" : "active"}, ${options.disconnected ? new Date() : null})`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, expires_at)
      values (${credential}, ${ws}, ${id}, ${connection}, 'machine', ${tokenHash()}, ${scopes}, ${options.expired ? new Date(0) : null})`;
    return {
      id,
      connection,
      credential,
      caller: {
        workspace_id: ws,
        participant_id: id,
        principal_kind: "machine",
        credential_id: credential,
        connection_id: connection,
      } satisfies Caller,
    };
  }

  async function conversation(
    kind: "public_channel" | "private_channel" | "dm" | "group_dm",
    members: readonly { readonly id: string }[],
  ) {
    const id = randomUUID();
    const pair =
      kind === "dm"
        ? members
            .map((member) => member.id)
            .toSorted()
            .join(":")
        : null;
    await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values (${id}, ${ws}, ${kind}, ${pair})`;
    for (const member of members)
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
        values (${ws}, ${id}, ${member.id}, 'member', 'authorised', 0)`;
    return id;
  }

  async function say(
    label: string,
    conversationId: string,
    sender: { readonly id: string },
    root: string | null = null,
    approval: string | null = null,
  ) {
    const id = randomUUID();
    const sequence = (sequences.get(conversationId) ?? 0) + 1;
    sequences.set(conversationId, sequence);
    labels.set(id, label);
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, kind, approval_id, correlation_id)
      values (${id}, ${ws}, ${conversationId}, ${sender.id}, ${sequence}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text: label }])},
        ${root}, ${approval === null ? "message" : "approval_request"}, ${approval}, ${approval})`;
    return id;
  }

  async function guest(
    handle: string,
    window: {
      readonly mode: "none" | "selected" | "thread_only" | "authorised";
      readonly root?: string;
    },
    status: "active" | "blocked" | "revoked" = "active",
    scopes: readonly string[] = readScopes,
  ) {
    const id = randomUUID();
    const contact = randomUUID();
    const credential = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "external_contact", role: "contact", display_name: handle, handle })}`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, blocked_at, revoked_at)
      values (${contact}, ${ws}, ${id}, ${`${handle}@example.test`}, ${[...scopes]}, ${status}, ${alice.id},
        ${status === "blocked" ? new Date() : null}, ${status === "revoked" ? new Date() : null})`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${credential}, ${ws}, ${id}, ${contact}, 'external-contact', ${tokenHash()}, ${[...scopes]})`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence, pinned_thread_root_id)
      values (${ws}, ${general}, ${id}, 'guest', ${window.mode}, ${window.mode === "authorised" ? 0 : WINDOW_FLOOR}, ${window.mode === "thread_only" ? (window.root ?? null) : null})`;
    if (window.mode === "selected")
      await admin`insert into private.contact_history_selections (workspace_id, conversation_id, participant_id, root_message_id)
        values (${ws}, ${general}, ${id}, ${window.root ?? null})`;
    return {
      id,
      contact,
      caller: {
        workspace_id: ws,
        participant_id: id,
        principal_kind: "external-contact",
        contact_id: contact,
        credential_id: credential,
      } satisfies Caller,
    };
  }

  const adapter = randomUUID();
  await admin`insert into public.adapters (id, workspace_id, kind, display_name, telegram_bot_username, created_by_participant_id, updated_by_participant_id)
    values (${adapter}, ${ws}, 'telegram', 'Notifications', 'notify_bot', ${alice.id}, ${alice.id})`;

  async function adapterPerson(handle: string, account: number, live: boolean) {
    const { id, caller } = await person(handle);
    await admin`insert into public.adapter_bindings (workspace_id, adapter_id, participant_id, kind, telegram_user_id, telegram_chat_id, verified_at, status, revoked_at)
      values (${ws}, ${adapter}, ${id}, 'telegram', ${account}, ${account}, now(), ${live ? "active" : "revoked"}, ${live ? null : new Date()})`;
    return { id, caller: { ...caller, auth_mode: "adapter" } satisfies Caller };
  }

  const ai = await program("agent", "codex", [...readScopes]);
  const approver = await program("agent", "claude", [
    ...readScopes,
    "approvals:read",
  ]);
  const service = await program("service", "nightly", [...readScopes]);
  const silent = await program("agent", "sender-only", ["messages:send"]);
  const expired = await program("agent", "expired", [...readScopes], {
    expired: true,
  });
  const disconnected = await program("agent", "disconnected", [...readScopes], {
    disconnected: true,
  });
  const linked = await adapterPerson("linked", 1, true);
  const unlinked = await adapterPerson("unlinked", 2, false);
  const removed = await person("removed", { revoked_at: new Date() });
  const left = await person("left");
  const carol = await person("carol");

  const general = await conversation("public_channel", [
    alice,
    bob,
    ai,
    approver,
    service,
    silent,
    expired,
    disconnected,
    linked,
    unlinked,
    removed,
    left,
  ]);
  const vault = await conversation("private_channel", [
    alice,
    ai,
    linked,
    left,
  ]);
  const lobby = await conversation("public_channel", [alice, carol]);
  const secret = await conversation("private_channel", [bob]);
  const archived = await conversation("private_channel", [alice]);
  const direct = await conversation("dm", [alice, bob]);
  const group = await conversation("group_dm", [alice, bob, service]);
  await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
    where conversation_id = ${vault} and participant_id = ${left.id}`;

  const early = await say("general: early root", general, alice);
  await say("general: early reply", general, ai, early);
  await say("general: last root before the window", general, bob);
  const recent = await say("general: new root", general, bob);
  await say("general: new reply to the early root", general, bob, early);
  await say("general: new reply", general, ai, recent);
  async function askApproval(
    conversationId: string,
    requester: { readonly id: string },
  ) {
    const approval = randomUUID();
    await admin`insert into public.approvals (id, workspace_id, conversation_id, requester_participant_id, required_approver_participant_id, action, parameters, parameters_sha256, reason, consequences, expires_at, create_idempotency_key, create_payload_hash)
      values (${approval}, ${ws}, ${conversationId}, ${requester.id}, ${alice.id}, 'deploy', '{}', ${"0".repeat(64)}, 'reason', 'consequences', now() + interval '1 day', ${approval}, ${"0".repeat(64)})`;
    return approval;
  }
  await say(APPROVAL, general, ai, null, await askApproval(general, ai));
  const vaultRoot = await say("vault: root", vault, alice);
  await say("vault: reply", vault, ai, vaultRoot);
  const lobbyRoot = await say("lobby: root", lobby, alice);
  await say(
    "lobby: approval",
    lobby,
    carol,
    null,
    await askApproval(lobby, carol),
  );
  await say("secret: root", secret, bob);
  await say(ARCHIVED, archived, alice);
  await admin`update public.conversations set archived_at = now() where id = ${archived}`;
  await say(DIRECT, direct, bob);
  await say(GROUP, group, bob);
  const doubleGuest = await guest("double", { mode: "none" });
  await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
    values (${ws}, ${lobby}, ${doubleGuest.id}, 'guest', 'none', 1)`;

  return {
    ws,
    labels,
    general,
    lobby,
    lobbyRoot,
    carol,
    doubleGuest,
    secret,
    archived,
    direct,
    group,
    earlyRoot: early,
    sequences,
    person,
    program,
    guest,
    conversation,
    vault,
    alice,
    bob,
    ai,
    approver,
    service,
    silent,
    expired,
    disconnected,
    linked,
    unlinked,
    removed,
    left,
    windowGuest: await guest("window", { mode: "none" }),
    trustedGuest: await guest("trusted", { mode: "authorised" }),
    selectedGuest: await guest("selected", { mode: "selected", root: early }),
    pinnedGuest: await guest("pinned", { mode: "thread_only", root: early }),
    blockedGuest: await guest("blocked", { mode: "none" }, "blocked"),
    revokedGuest: await guest("revoked", { mode: "none" }, "revoked"),
  };
}
export type Workspace = Awaited<ReturnType<typeof buildWorkspace>>;

function tokenHash() {
  return (randomUUID() + randomUUID()).replaceAll("-", "");
}

export async function becomeCaller(tx: TransactionSql, caller: Caller) {
  for (const claim of CLAIMS)
    await tx`select set_config(${`nech.${claim}`}, ${caller[claim] ?? ""}, true)`;
}

export function sortedIds(rows: Iterable<{ readonly id: string }>) {
  return [...rows].map(({ id }) => id).toSorted();
}
