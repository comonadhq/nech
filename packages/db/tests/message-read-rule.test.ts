import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres, { type Sql, type TransactionSql } from "postgres";
import { ADMIN_URL } from "./test-env";

const RULE_BEFORE_ADR_0053 = `
  workspace_id = private.current_workspace_id()
  and private.is_conversation_member(workspace_id, conversation_id)
  and private.has_scope('messages:read')
  and (approval_id is null or private.is_approval_visible_to_principal(workspace_id, approval_id))
  and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), id))`;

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
type Claim = (typeof CLAIMS)[number];
type Caller = Readonly<Partial<Record<Claim, string>>>;

const GENERAL = [
  "general: early root",
  "general: early reply",
  "general: last root before the window",
  "general: new root",
  "general: new reply to the early root",
  "general: new reply",
];
const APPROVAL = "general: approval";
const VAULT = ["vault: root", "vault: reply"];
const LOBBY = ["lobby: root", "lobby: approval"];
const ARCHIVED = "archived: root";
const DIRECT = "direct: root";
const GROUP = "group: root";
const FOREIGN = "other Workspace: root";
const WINDOW = ["general: new root", "general: new reply"];
const EARLY_THREAD = [
  "general: early root",
  "general: early reply",
  "general: new reply to the early root",
];

const WINDOW_FLOOR = 3;

async function buildWorkspace(admin: Sql) {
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
      readonly mode: "none" | "selected" | "thread_only";
      readonly root?: string;
    },
    status: "active" | "blocked" | "revoked" = "active",
  ) {
    const id = randomUUID();
    const contact = randomUUID();
    const credential = randomUUID();
    await admin`insert into public.participants ${admin({ id, workspace_id: ws, kind: "external_contact", role: "contact", display_name: handle, handle })}`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, blocked_at, revoked_at)
      values (${contact}, ${ws}, ${id}, ${`${handle}@example.test`}, array['messages:read'], ${status}, ${alice.id},
        ${status === "blocked" ? new Date() : null}, ${status === "revoked" ? new Date() : null})`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${credential}, ${ws}, ${id}, ${contact}, 'external-contact', ${tokenHash()}, array['messages:read'])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence, pinned_thread_root_id)
      values (${ws}, ${general}, ${id}, 'guest', ${window.mode}, ${WINDOW_FLOOR}, ${window.mode === "thread_only" ? (window.root ?? null) : null})`;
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

  const ai = await program("agent", "codex", ["messages:read"]);
  const approver = await program("agent", "claude", [
    "messages:read",
    "approvals:read",
  ]);
  const service = await program("service", "nightly", ["messages:read"]);
  const silent = await program("agent", "sender-only", ["messages:send"]);
  const expired = await program("agent", "expired", ["messages:read"], {
    expired: true,
  });
  const disconnected = await program(
    "agent",
    "disconnected",
    ["messages:read"],
    { disconnected: true },
  );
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
  await say("lobby: root", lobby, alice);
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
    carol,
    doubleGuest,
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
    selectedGuest: await guest("selected", { mode: "selected", root: early }),
    pinnedGuest: await guest("pinned", { mode: "thread_only", root: early }),
    blockedGuest: await guest("blocked", { mode: "none" }, "blocked"),
    revokedGuest: await guest("revoked", { mode: "none" }, "revoked"),
  };
}
type Workspace = Awaited<ReturnType<typeof buildWorkspace>>;

function tokenHash() {
  return (randomUUID() + randomUUID()).replaceAll("-", "");
}

async function becomeCaller(tx: TransactionSql, caller: Caller) {
  for (const claim of CLAIMS)
    await tx`select set_config(${`nech.${claim}`}, ${caller[claim] ?? ""}, true)`;
}

function sortedIds(rows: Iterable<{ readonly id: string }>) {
  return [...rows].map(({ id }) => id).toSorted();
}

async function readWithBothRules(tx: TransactionSql, caller: Caller) {
  await becomeCaller(tx, caller);
  await tx`set local role nech_tenant`;
  const now = await tx<{ id: string }[]>`select id from public.messages`;
  await tx`reset role`;
  const before = await tx.unsafe<{ id: string }[]>(
    `select id from public.messages where ${RULE_BEFORE_ADR_0053}`,
  );
  return { now: sortedIds(now), before: sortedIds(before) };
}

describe("the rule that decides which Messages a caller reads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 3,
    prepare: false,
    onnotice: () => {},
  });
  let home: Workspace;
  let olga: Caller;
  let foreignMessage: string;
  let foreignGuest: string;

  beforeAll(async () => {
    const [here, other] = await Promise.all([
      buildWorkspace(admin),
      buildWorkspace(admin),
    ]);
    home = here;
    olga = other.bob.caller;
    foreignGuest = other.windowGuest.id;
    foreignMessage = randomUUID();
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where workspace_id = ${other.ws} and participant_id = ${other.bob.id} and conversation_id <> ${other.general}`;
    await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
      values (${foreignMessage}, ${other.ws}, ${other.general}, ${other.bob.id}, 100, 'foreign', ${"0".repeat(64)}, ${admin.json([{ type: "text", text: FOREIGN }])})`;
    for (const [id, label] of other.labels)
      home.labels.set(id, `other Workspace: ${label}`);
    home.labels.set(foreignMessage, FOREIGN);
  }, 60_000);

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  function callers(): readonly (readonly [
    string,
    Caller,
    readonly string[],
  ])[] {
    const everything = [
      ...GENERAL,
      APPROVAL,
      ...VAULT,
      ...LOBBY,
      ARCHIVED,
      DIRECT,
      GROUP,
    ];
    const foreign = [...GENERAL, APPROVAL].map(
      (label) => `other Workspace: ${label}`,
    );
    return [
      ["a person", home.alice.caller, everything],
      ["an AI", home.ai.caller, [...GENERAL, ...VAULT]],
      [
        "an AI that reads Approvals",
        home.approver.caller,
        [...GENERAL, APPROVAL],
      ],
      ["a service", home.service.caller, [...GENERAL, GROUP]],
      ["a person of one Channel", home.carol.caller, LOBBY],
      ["a guest with a History Window", home.windowGuest.caller, WINDOW],
      ["a guest of two Channels", home.doubleGuest.caller, WINDOW],
      [
        "a guest with a selected Thread",
        home.selectedGuest.caller,
        [...WINDOW, ...EARLY_THREAD],
      ],
      ["a guest of one Thread", home.pinnedGuest.caller, EARLY_THREAD],
      ["a blocked guest", home.blockedGuest.caller, []],
      ["a revoked guest", home.revokedGuest.caller, []],
      [
        "an Adapter session",
        home.linked.caller,
        [...GENERAL, APPROVAL, ...VAULT],
      ],
      ["an Adapter session with no live link", home.unlinked.caller, []],
      ["a revoked person", home.removed.caller, []],
      [
        "a person who left a private Channel",
        home.left.caller,
        [...GENERAL, APPROVAL],
      ],
      ["an AI with no messages:read", home.silent.caller, []],
      ["an AI with an expired token", home.expired.caller, []],
      ["an AI with a revoked Connection", home.disconnected.caller, []],
      ["a person of a different Workspace", olga, [...foreign, FOREIGN]],
      [
        "a person of a different Workspace who names this one",
        { ...olga, workspace_id: home.ws },
        [],
      ],
      [
        "a person of this Workspace who names a different one",
        { ...home.alice.caller, workspace_id: olga.workspace_id ?? "" },
        [],
      ],
      [
        "an AI that calls itself a person",
        { ...home.ai.caller, principal_kind: "human" },
        [],
      ],
      [
        "a caller of an unknown kind",
        { ...home.alice.caller, principal_kind: "oversight-reader" },
        [],
      ],
      ["no caller", {}, []],
    ];
  }

  test("[control:message-read-same] each kind of caller reads the same Messages as before ADR 0053", async () => {
    const read = await admin.begin(
      "isolation level repeatable read",
      async (tx) => {
        const seen: [string, string[], string[]][] = [];
        for (const [name, caller] of callers()) {
          const { now, before } = await readWithBothRules(tx, caller);
          seen.push([name, now, before]);
        }
        return seen;
      },
    );
    expect(read.map(([name, now]) => [name, now])).toEqual(
      read.map(([name, , before]) => [name, before]),
    );
    expect(
      read.map(([name, now]) => [
        name,
        now.map((id) => home.labels.get(id)).toSorted(),
      ]),
    ).toEqual(callers().map(([name, , labels]) => [name, labels.toSorted()]));
  }, 30_000);

  test("[control:message-read-members] the list of Conversations holds each one, and only each one, that the caller is a member of", async () => {
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const [name, caller] of callers()) {
        await becomeCaller(tx, caller);
        const listed = await tx<
          { id: string }[]
        >`select private.member_conversation_ids() as id`;
        const asked = await tx<{ id: string }[]>`
          select id from public.conversations
          where workspace_id = any(${[home.ws, olga.workspace_id ?? ""]}::uuid[])
            and private.is_conversation_member(workspace_id, id)`;
        expect({ name, ids: sortedIds(listed) }).toEqual({
          name,
          ids: sortedIds(asked),
        });
      }
    });
  });

  test("[control:message-read-window] the check of the History Window holds the live membership of the External Contact", async () => {
    const inWindow =
      [...home.labels].find(([, label]) => label === WINDOW[0])?.[0] ?? null;
    await admin.begin(async (tx) => {
      await becomeCaller(tx, home.windowGuest.caller);
      const passes = async (participantId: string) => {
        const [row] = await tx<{ passes: boolean }[]>`
          select private.is_message_in_member_window(${home.ws}, ${home.general}, ${participantId}, ${inWindow}) as passes`;
        return row?.passes;
      };
      expect({
        guest: await passes(home.windowGuest.id),
        personOutsideTheChannel: await passes(home.carol.id),
        guestOfADifferentWorkspace: await passes(foreignGuest),
      }).toEqual({
        guest: true,
        personOutsideTheChannel: false,
        guestOfADifferentWorkspace: false,
      });
      await tx`savepoint live_membership`;
      await tx`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
        where conversation_id = ${home.general} and participant_id = ${home.windowGuest.id}`;
      expect(await passes(home.windowGuest.id)).toBe(false);
      await tx`rollback to savepoint live_membership`;
    });
  });

  test("[control:message-read-null] an empty or broken setting never opens a Message", async () => {
    const required: Record<string, readonly Claim[]> = {
      human: ["workspace_id", "participant_id", "principal_kind", "user_id"],
      machine: [
        "workspace_id",
        "participant_id",
        "principal_kind",
        "credential_id",
        "connection_id",
      ],
      "external-contact": [
        "workspace_id",
        "participant_id",
        "principal_kind",
        "contact_id",
        "credential_id",
      ],
    };
    const readers = [
      home.alice.caller,
      home.ai.caller,
      home.service.caller,
      home.windowGuest.caller,
      home.linked.caller,
    ];
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const reader of readers) {
        const complete = await readWithBothRules(tx, reader);
        expect(complete.now).not.toEqual([]);
        for (const claim of CLAIMS)
          for (const value of ["", "not-a-value"]) {
            const { now, before } = await readWithBothRules(tx, {
              ...reader,
              [claim]: value,
            });
            expect({ claim, value, ids: now }).toEqual({
              claim,
              value,
              ids: before,
            });
            expect(complete.now).toEqual(expect.arrayContaining(now));
            if (required[reader.principal_kind]?.includes(claim))
              expect({ claim, value, ids: now }).toEqual({
                claim,
                value,
                ids: [],
              });
          }
      }
    });
  }, 60_000);

  test("[control:message-read-no-setting] a session with no setting at all reads nothing", async () => {
    const fresh = postgres(ADMIN_URL, { max: 1, prepare: false });
    try {
      const rows = await fresh.begin(async (tx) => {
        const [setting] =
          await tx`select current_setting('nech.workspace_id', true) as value`;
        expect(setting?.value).toBeNull();
        await tx`set local role nech_tenant`;
        return tx`select id from public.messages`;
      });
      expect([...rows]).toEqual([]);
    } finally {
      await fresh.end({ timeout: 5 });
    }
  });

  test("[control:message-read-changed-setting] a guest who changes the caller inside a running statement reads no Message outside the History Window", async () => {
    const changes: readonly (readonly [Claim, string, string[]])[] = [
      ["principal_kind", "human", ["general: new reply"]],
      ["participant_id", home.alice.id, ["general: new reply"]],
    ];
    for (const [claim, value, reads] of changes)
      await admin.begin(async (tx) => {
        await becomeCaller(tx, home.windowGuest.caller);
        await tx`set local enable_sort = off`;
        await tx`set local enable_seqscan = off`;
        await tx`set local enable_bitmapscan = off`;
        await tx`set local role nech_tenant`;
        const rows = await tx<{ id: string }[]>`
          select id, set_config(${`nech.${claim}`}, ${value}, true) from public.messages
          where conversation_id = ${home.general} order by sequence desc`;
        expect({
          claim,
          reads: rows.map(({ id }) => home.labels.get(id)).toSorted(),
        }).toEqual({ claim, reads });
      });
  });

  test("[control:message-read-one-call] in a statement with two callers, each Message is one that one of them reads alone", async () => {
    const everyone = callers().map(([, caller]) => caller);
    const withOneOther = (caller: Caller): readonly Caller[] =>
      CLAIMS.flatMap((claim) =>
        [...new Set(["", ...everyone.map((other) => other[claim] ?? "")])].map(
          (value) => ({ ...caller, [claim]: value }),
        ),
      );
    const setClaims = (caller: Caller) =>
      CLAIMS.map(
        (claim) =>
          `set_config('nech.${claim}', '${caller[claim] ?? ""}', true)`,
      ).join(" || ");
    await admin.begin("isolation level repeatable read", async (tx) => {
      const readAlone = async (caller: Caller) =>
        (await readWithBothRules(tx, caller)).before;
      let pairs = 0;
      for (const first of everyone) {
        const firstReads = await readAlone(first);
        if (firstReads.length === 0) continue;
        for (const second of [...everyone, ...withOneOther(first)]) {
          const alone = new Set([...firstReads, ...(await readAlone(second))]);
          await tx`set local role nech_tenant`;
          const rows = await tx.unsafe<{ id: string }[]>(`
            select found.id
            from (values (1), (2), (3), (4)) step(n)
            cross join lateral (
              select case step.n % 2 when 1 then ${setClaims(first)} else ${setClaims(second)} end as done
              offset 0
            ) named
            cross join lateral (
              select id from public.messages
              where named.done is not null
                and (step.n = 1 and conversation_id <> '${home.lobby}' and conversation_id <> '${home.general}'
                     or step.n = 2 and conversation_id = '${home.lobby}'
                     or step.n = 3 and conversation_id = '${home.general}' and thread_root_message_id is null
                     or step.n = 4 and conversation_id = '${home.general}' and thread_root_message_id is not null)
              offset 0
            ) found`);
          await tx`reset role`;
          pairs += 1;
          expect({
            first,
            second,
            others: rows
              .filter(({ id }) => !alone.has(id))
              .map(({ id }) => home.labels.get(id)),
          }).toEqual({ first, second, others: [] });
        }
      }
      expect(pairs).toBeGreaterThan(500);
    });
  }, 120_000);

  test("[control:message-read-once] the number of questions about the caller does not grow with the Messages", async () => {
    const calls = await admin.begin(async (tx) => {
      await becomeCaller(tx, home.ai.caller);
      await tx`set local track_functions = 'all'`;
      await tx`set local role nech_tenant`;
      const rows =
        await tx`select id from public.messages where conversation_id = ${home.vault}`;
      expect(rows).toHaveLength(VAULT.length);
      await tx`reset role`;
      return tx`select funcname as name, calls::int from pg_stat_xact_user_functions
        where funcname in ('is_conversation_member', 'member_conversation_ids', 'has_scope') order by 1`;
    });
    expect([...calls]).toEqual([
      { name: "has_scope", calls: 2 },
      { name: "member_conversation_ids", calls: 2 },
    ]);
  });

  test("[control:message-read-end] an access that ends stops the read in the next statement of an open transaction", async () => {
    const ending = await buildWorkspace(admin);
    const label = (rows: Iterable<{ readonly id: string }>) =>
      sortedIds(rows)
        .map((id) => ending.labels.get(id))
        .toSorted();
    const cases: readonly (readonly [
      string,
      Caller,
      () => PromiseLike<unknown>,
      readonly string[],
    ])[] = [
      [
        "the membership of a person ends",
        ending.alice.caller,
        () => admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
          where conversation_id = ${ending.vault} and participant_id = ${ending.alice.id}`,
        [...GENERAL, APPROVAL, ...LOBBY, ARCHIVED, DIRECT, GROUP],
      ],
      [
        "the membership of a guest ends",
        ending.selectedGuest.caller,
        () => admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
          where conversation_id = ${ending.general} and participant_id = ${ending.selectedGuest.id}`,
        [],
      ],
      [
        "an admin blocks a guest",
        ending.windowGuest.caller,
        () =>
          admin`update public.contacts set status = 'blocked', blocked_at = now() where id = ${ending.windowGuest.contact}`,
        [],
      ],
      [
        "the token of an AI ends",
        ending.ai.caller,
        () =>
          admin`update private.credentials set revoked_at = now() where id = ${ending.ai.credential}`,
        [],
      ],
      [
        "the scope of an AI ends",
        ending.approver.caller,
        () =>
          admin`update private.credentials set scopes = array['messages:send'] where id = ${ending.approver.credential}`,
        [],
      ],
      [
        "the Connection of a service ends",
        ending.service.caller,
        () =>
          admin`update public.connections set status = 'revoked', revoked_at = now() where id = ${ending.service.connection}`,
        [],
      ],
      [
        "the link of an Adapter session ends",
        ending.linked.caller,
        () =>
          admin`update public.adapter_bindings set status = 'revoked', revoked_at = now() where participant_id = ${ending.linked.id}`,
        [],
      ],
      [
        "a person leaves the Workspace",
        ending.bob.caller,
        () =>
          admin`update public.participants set revoked_at = now() where id = ${ending.bob.id}`,
        [],
      ],
    ];
    for (const [name, caller, end, rest] of cases)
      await admin.begin("isolation level read committed", async (open) => {
        await becomeCaller(open, caller);
        await open`set local role nech_tenant`;
        await open`set local plan_cache_mode = force_generic_plan`;
        await open`prepare read_messages as select id from public.messages`;
        const first = label(
          await open<{ id: string }[]>`execute read_messages`,
        );
        expect({ name, more: first.length > rest.length }).toEqual({
          name,
          more: true,
        });
        await end();
        expect({
          name,
          reads: label(await open<{ id: string }[]>`execute read_messages`),
        }).toEqual({ name, reads: rest.toSorted() });
        await open`deallocate read_messages`;
        const { now, before } = await admin.begin((tx) =>
          readWithBothRules(tx, caller),
        );
        expect({ name, ids: now }).toEqual({ name, ids: before });
      });
  }, 60_000);

  test("[control:message-read-snapshot] a read snapshot keeps one state until its end, as before", async () => {
    const ending = await buildWorkspace(admin);
    await admin.begin("isolation level repeatable read", async (open) => {
      const first = await readWithBothRules(open, ending.alice.caller);
      await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
        where conversation_id = ${ending.vault} and participant_id = ${ending.alice.id}`;
      const second = await readWithBothRules(open, ending.alice.caller);
      expect(first.now).toEqual(first.before);
      expect(second).toEqual(first);
    });
    const { now, before } = await admin.begin((tx) =>
      readWithBothRules(tx, ending.alice.caller),
    );
    expect(now).toEqual(before);
    expect(now.map((id) => ending.labels.get(id))).not.toContain("vault: root");
  }, 60_000);
});
