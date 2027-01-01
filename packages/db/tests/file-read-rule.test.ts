import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres, { type Sql, type TransactionSql } from "postgres";
import { ADMIN_URL } from "./test-env";

const RULE_OF_FILES_BEFORE = `
  workspace_id = private.current_workspace_id()
  and private.is_conversation_member(workspace_id, conversation_id)
  and private.has_scope('artefacts:read')
  and (restricted_to_participant_id is null
       or restricted_to_participant_id = private.current_participant_id())
  and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_artefact_visible_to_principal(workspace_id, conversation_id, id))`;
const RULE_OF_VERSIONS_BEFORE = `
  workspace_id = private.current_workspace_id()
  and private.is_conversation_member(workspace_id, conversation_id)
  and private.has_scope('artefacts:read')
  and exists (select 1 from public.artefacts a
       where a.workspace_id = artefact_versions.workspace_id
         and a.id = artefact_versions.artefact_id
         and (a.restricted_to_participant_id is null
              or a.restricted_to_participant_id = private.current_participant_id()))
  and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_artefact_visible_to_principal(workspace_id, conversation_id, artefact_id))`;

const CLAIMS = [
  "workspace_id",
  "participant_id",
  "principal_kind",
  "user_id",
  "credential_id",
  "connection_id",
  "contact_id",
  "auth_mode",
] as const;
type Caller = Readonly<Partial<Record<(typeof CLAIMS)[number], string>>>;

const tokenHash = () => (randomUUID() + randomUUID()).replaceAll("-", "");

async function buildWorkspace(admin: Sql) {
  const ws = randomUUID();
  const labels = new Map<string, string>();
  let sequence = 0;
  await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`file-${ws.slice(0, 8)}`}, 'File rule')`;

  async function person(handle: string, extra: object = {}) {
    const id = randomUUID();
    const user = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "human", role: "member", user_id: user, display_name: handle, handle, ...extra })}`;
    const caller: Caller = {
      workspace_id: ws,
      participant_id: id,
      principal_kind: "human",
      user_id: user,
      auth_mode: "supabase-jwt",
    };
    return { id, caller };
  }

  const alice = await person("alice", { role: "owner" });
  const bob = await person("bob");
  const removed = await person("removed", { revoked_at: new Date() });
  const left = await person("left");

  async function program(
    handle: string,
    scopes: string[],
    ended: "credential" | "connection" | null = null,
  ) {
    const id = randomUUID();
    const connection = randomUUID();
    const credential = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "agent", role: "member", display_name: handle, handle, owner_participant_id: alice.id })}`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, revoked_at)
      values (${connection}, ${ws}, ${id}, 'mcp', 'codex', ${ended === "connection" ? "revoked" : "active"}, ${ended === "connection" ? new Date() : null})`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, expires_at)
      values (${credential}, ${ws}, ${id}, ${connection}, 'machine', ${tokenHash()}, ${scopes}, ${ended === "credential" ? new Date(0) : null})`;
    const caller: Caller = {
      workspace_id: ws,
      participant_id: id,
      principal_kind: "machine",
      credential_id: credential,
      connection_id: connection,
    };
    return { id, caller };
  }

  const reader = await program("reader", ["artefacts:read"]);
  const sender = await program("sender", ["messages:read", "artefacts:write"]);
  const expired = await program("expired", ["artefacts:read"], "credential");
  const cut = await program("cut", ["artefacts:read"], "connection");

  async function conversation(
    kind: "public_channel" | "private_channel",
    members: readonly { readonly id: string }[],
  ) {
    const id = randomUUID();
    await admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${ws}, ${kind})`;
    for (const member of members) {
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
        values (${ws}, ${id}, ${member.id}, 'member', 'authorised', 0)`;
    }
    return id;
  }
  const everybody = [alice, bob, removed, left, reader, sender, expired, cut];
  const general = await conversation("public_channel", everybody);
  const vault = await conversation("private_channel", [alice, left, reader]);
  await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
    where conversation_id = ${vault} and participant_id = ${left.id}`;

  async function say(conversationId: string, root: string | null = null) {
    const id = randomUUID();
    sequence += 1;
    await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, kind)
      values (${id}, ${ws}, ${conversationId}, ${alice.id}, ${sequence}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text: "file" }])}, ${root}, 'message')`;
    return id;
  }

  async function guest(
    handle: string,
    mode: "none" | "thread_only",
    root: string | null,
    status: "active" | "revoked" = "active",
  ) {
    const id = randomUUID();
    const contact = randomUUID();
    const credential = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "external_contact", role: "contact", display_name: handle, handle })}`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, revoked_at)
      values (${contact}, ${ws}, ${id}, ${`${handle}@example.test`}, array['artefacts:read'], ${status}, ${alice.id}, ${status === "revoked" ? new Date() : null})`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${credential}, ${ws}, ${id}, ${contact}, 'external-contact', ${tokenHash()}, array['artefacts:read'])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence, pinned_thread_root_id)
      values (${ws}, ${general}, ${id}, 'guest', ${mode}, 1, ${root})`;
    const caller: Caller = {
      workspace_id: ws,
      participant_id: id,
      principal_kind: "external-contact",
      contact_id: contact,
      credential_id: credential,
    };
    return { id, caller };
  }

  async function file(
    label: string,
    conversationId: string,
    options: {
      readonly message?: string;
      readonly restrictedTo?: string;
      readonly by?: string;
    } = {},
  ) {
    const id = randomUUID();
    const owner = options.by ?? alice.id;
    labels.set(id, label);
    await admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, source_message_id, restricted_to_participant_id)
      values (${id}, ${ws}, ${conversationId}, ${owner}, ${label}, 2, ${options.message ?? null}, ${options.restrictedTo ?? null})`;
    for (const number of [1, 2]) {
      const version = randomUUID();
      labels.set(version, `${label} v${number}`);
      await admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scan_attempt, scan_verdict, scan_engine, scanned_at, idempotency_key, payload_hash)
        values (${version}, ${ws}, ${conversationId}, ${id}, ${number}, ${owner}, 'window.png', 'image/png', 'image/png', 10, ${"a".repeat(64)}, 'artefacts', ${`${ws}/${id}/${version}`}, 'clean', 1, 'clean', 'test', now(), ${version}, ${"b".repeat(64)})`;
    }
  }

  const early = await say(general);
  const late = await say(general);
  const windowGuest = await guest("window", "none", null);
  const pinnedGuest = await guest("pinned", "thread_only", early);
  const revokedGuest = await guest("ended", "none", null, "revoked");
  await file("early", general, { message: early });
  await file("late", general, { message: late });
  await file("loose", general);
  await file("only bob", general, { restrictedTo: bob.id });
  await file("only guest", general, { restrictedTo: windowGuest.id });
  await file("of guest", general, { by: windowGuest.id });
  await file("vault", vault);

  return {
    labels,
    general,
    callers: {
      alice: alice.caller,
      bob: bob.caller,
      removed: removed.caller,
      left: left.caller,
      reader: reader.caller,
      sender: sender.caller,
      expired: expired.caller,
      cut: cut.caller,
      windowGuest: windowGuest.caller,
      pinnedGuest: pinnedGuest.caller,
      revokedGuest: revokedGuest.caller,
      nobody: {},
    },
  };
}
type Workspace = Awaited<ReturnType<typeof buildWorkspace>>;

async function become(tx: TransactionSql, caller: Caller) {
  for (const claim of CLAIMS) {
    await tx`select set_config(${`nech.${claim}`}, ${caller[claim] ?? ""}, true)`;
  }
}

describe("[control:files-read-rule] The rule that decides which files a caller reads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  let workspace: Workspace;

  beforeAll(async () => {
    workspace = await buildWorkspace(admin);
  });
  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  const read = (
    table: "artefacts" | "artefact_versions",
    ruleBefore: string,
    caller: Caller,
  ) =>
    admin.begin(async (tx) => {
      await become(tx, caller);
      await tx`set local role nech_tenant`;
      const now = await tx.unsafe<{ id: string }[]>(
        `select id from public.${table}`,
      );
      await tx`reset role`;
      const before = await tx.unsafe<{ id: string }[]>(
        `select id from public.${table} where ${ruleBefore}`,
      );
      const names = (rows: readonly { readonly id: string }[]) =>
        rows.map(({ id }) => workspace.labels.get(id) ?? id).toSorted();
      return { now: names(now), before: names(before) };
    });

  const FILES = {
    alice: ["early", "late", "loose", "of guest", "vault"],
    bob: ["early", "late", "loose", "of guest", "only bob"],
    reader: ["early", "late", "loose", "of guest", "vault"],
    left: ["early", "late", "loose", "of guest"],
    windowGuest: ["late", "of guest", "only guest"],
    pinnedGuest: ["early"],
    removed: [],
    sender: [],
    expired: [],
    cut: [],
    revokedGuest: [],
    nobody: [],
  } satisfies Record<keyof Workspace["callers"], readonly string[]>;
  const NAMES = [
    "alice",
    "bob",
    "reader",
    "left",
    "windowGuest",
    "pinnedGuest",
    "removed",
    "sender",
    "expired",
    "cut",
    "revokedGuest",
    "nobody",
  ] as const satisfies readonly (keyof typeof FILES)[];

  test("each kind of caller reads the same files and versions as before", async () => {
    expect(Object.keys(workspace.callers)).toHaveLength(NAMES.length);
    for (const name of NAMES) {
      const caller = workspace.callers[name];
      const files = await read("artefacts", RULE_OF_FILES_BEFORE, caller);
      expect({ name, files: files.now }).toEqual({ name, files: files.before });
      expect({ name, files: files.now }).toEqual({
        name,
        files: [...FILES[name]],
      });
      const versions = await read(
        "artefact_versions",
        RULE_OF_VERSIONS_BEFORE,
        caller,
      );
      expect({ name, versions: versions.now }).toEqual({
        name,
        versions: versions.before,
      });
      expect(versions.now).toEqual(
        FILES[name].flatMap((label) => [`${label} v1`, `${label} v2`]),
      );
    }
  });

  test("an access that ends stops the next read of the same transaction", async () => {
    await admin.begin(async (tx) => {
      const caller = workspace.callers.bob;
      await become(tx, caller);
      const count = async () => {
        await tx`set local role nech_tenant`;
        const rows = await tx`select id from public.artefact_versions`;
        await tx`reset role`;
        return rows.length;
      };
      expect(await count()).toBe(10);
      await tx`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
        where conversation_id = ${workspace.general} and participant_id = ${caller.participant_id ?? null}`;
      expect(await count()).toBe(0);
    });
  });
});
