import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres, { type Sql, type TransactionSql } from "postgres";
import {
  becomeCaller,
  buildWorkspace,
  CLAIMS,
  sortedIds,
  type Caller,
  type Claim,
  type Workspace,
} from "./read-rule-callers";
import { databaseUrl, withMigrationDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

const TABLES = ["requests", "request_transitions", "handoffs"] as const;
type Table = (typeof TABLES)[number];
type Reads<T> = Readonly<Record<Table, T>>;

const RULE_BEFORE_ADR_0055: Reads<string> = {
  requests: `
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_request_visible_to_principal(workspace_id, conversation_id, id))`,
  request_transitions: `
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_request_visible_to_principal(workspace_id, conversation_id, request_id))`,
  handoffs: `
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_handoff_visible_to_principal(workspace_id, conversation_id, id))`,
};

const ORDERS_OF_A_PAGE: readonly (readonly Table[])[] = TABLES.flatMap(
  (first) => {
    const others = TABLES.filter((table) => table !== first);
    return [
      [first, ...others],
      [first, ...others.toReversed()],
    ];
  },
);

const READ_SCOPES = ["messages:read", "requests:read", "handoffs:read"];
const HASH = "0".repeat(64);
const EARLY = "general, in the early Thread";
const EARLY_TOO = "general, later in the early Thread";
const NEW = "general, after the window opens";
const GENERAL = [EARLY, EARLY_TOO, NEW];
const LOBBY = "lobby, before the window opens";
const EVERYTHING_OF_ALICE = [
  ...GENERAL,
  LOBBY,
  "vault",
  "archived",
  "direct",
  "group",
];
const NOTHING: Reads<string[]> = {
  requests: [],
  request_transitions: [],
  handoffs: [],
};

const everyTable = (labels: readonly string[]): Reads<readonly string[]> => ({
  requests: labels,
  request_transitions: labels.flatMap((label) => [label, label]),
  handoffs: labels,
});

async function addWork(admin: Sql, workspace: Workspace) {
  const { ws, alice, bob, carol, ai, service } = workspace;
  const labels = new Map<string, string>();

  async function sayAbout(
    conversationId: string,
    root: string | null,
    subject: { readonly requestId: string } | { readonly handoffId: string },
  ) {
    const id = randomUUID();
    const sequence = (workspace.sequences.get(conversationId) ?? 0) + 1;
    workspace.sequences.set(conversationId, sequence);
    const isRequest = "requestId" in subject;
    const about = isRequest ? subject.requestId : subject.handoffId;
    const reference = isRequest
      ? {
          type: "request_ref",
          ...subject,
          action: "create",
          status: "requested",
        }
      : { type: "handoff_ref", ...subject, action: "create", status: "open" };
    await admin`insert into public.messages ${admin({
      id,
      workspace_id: ws,
      conversation_id: conversationId,
      sender_participant_id: bob.id,
      sequence,
      idempotency_key: id,
      payload_hash: HASH,
      blocks: admin.json([{ type: "text", text: "About work" }, reference]),
      thread_root_message_id: root,
      kind: isRequest ? "request" : "handoff",
      request_id: isRequest ? about : null,
      handoff_id: isRequest ? null : about,
      correlation_id: about,
    })}`;
    return id;
  }

  async function add(
    label: string,
    ids: { readonly request: string; readonly handoff: string },
    conversationId: string,
    from: string,
    to: string,
    createdAt: Date,
    root: string | null = null,
  ) {
    await admin`insert into public.requests ${admin({
      id: ids.request,
      workspace_id: ws,
      conversation_id: conversationId,
      requester_participant_id: from,
      assignee_participant_id: to,
      title: label,
      body: "Body",
      status: "accepted",
      correlation_id: ids.request,
      expires_at: new Date(Date.now() + 86_400_000),
      transition_count: 1,
      create_idempotency_key: ids.request,
      create_payload_hash: HASH,
      created_at: createdAt,
    })}`;
    const message = await sayAbout(conversationId, root, {
      requestId: ids.request,
    });
    for (const [seq, action, before, after, actor] of [
      [0, "create", null, "requested", from],
      [1, "accept", "requested", "accepted", to],
    ] as const) {
      const id = randomUUID();
      labels.set(id, label);
      await admin`insert into public.request_transitions ${admin({
        id,
        workspace_id: ws,
        conversation_id: conversationId,
        request_id: ids.request,
        seq,
        action,
        from_status: before,
        to_status: after,
        actor_kind: "participant",
        actor_participant_id: actor,
        message_id: message,
        occurred_at: createdAt,
      })}`;
    }
    await admin`insert into public.handoffs ${admin({
      id: ids.handoff,
      workspace_id: ws,
      conversation_id: conversationId,
      sender_participant_id: from,
      recipient_participant_id: to,
      title: label,
      objective: "Objective",
      summary: "Summary",
      expected_result: "Result",
      idempotency_key: ids.handoff,
      payload_hash: HASH,
      created_at: createdAt,
    })}`;
    const origin = await sayAbout(conversationId, root, {
      handoffId: ids.handoff,
    });
    await admin`update public.handoffs set origin_message_id = ${origin} where id = ${ids.handoff}`;
    labels.set(ids.request, label);
    labels.set(ids.handoff, label);
  }

  const some = () => ({ request: randomUUID(), handoff: randomUUID() });
  const [firstRequest = "", middleRequest = "", lastRequest = ""] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ].toSorted();
  const now = Date.now();
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000);
  await add(
    EARLY,
    { ...some(), request: lastRequest },
    workspace.general,
    alice.id,
    bob.id,
    at(9),
    workspace.earlyRoot,
  );
  await add(
    EARLY_TOO,
    { ...some(), request: middleRequest },
    workspace.general,
    alice.id,
    bob.id,
    at(8),
    workspace.earlyRoot,
  );
  await add(
    NEW,
    { ...some(), request: firstRequest },
    workspace.general,
    bob.id,
    alice.id,
    at(1),
  );
  await add(
    LOBBY,
    some(),
    workspace.lobby,
    alice.id,
    carol.id,
    at(5),
    workspace.lobbyRoot,
  );
  for (const [label, conversationId, from, to] of [
    ["vault", workspace.vault, alice.id, ai.id],
    ["secret", workspace.secret, bob.id, service.id],
    ["archived", workspace.archived, alice.id, bob.id],
    ["direct", workspace.direct, bob.id, alice.id],
    ["group", workspace.group, bob.id, service.id],
  ] as const)
    await add(label, some(), conversationId, from, to, at(5));
  return labels;
}

async function buildWithWork(admin: Sql) {
  const workspace = await buildWorkspace(admin, READ_SCOPES);
  const { ws, general } = workspace;
  const mute = await workspace.program("agent", "mute", ["messages:send"]);
  const requestReader = await workspace.program("agent", "request-reader", [
    "requests:read",
  ]);
  const handoffReader = await workspace.program("agent", "handoff-reader", [
    "handoffs:read",
  ]);
  for (const { id } of [mute, requestReader, handoffReader])
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${general}, ${id}, 'member', 'authorised', 0)`;
  return {
    ...workspace,
    talkGuest: await workspace.guest("talk", { mode: "authorised" }, "active", [
      "messages:read",
    ]),
    mute,
    requestReader,
    handoffReader,
    work: await addWork(admin, workspace),
  };
}
type WorkspaceWithWork = Awaited<ReturnType<typeof buildWithWork>>;

async function readTables(
  tx: TransactionSql,
  rules: Reads<string>,
): Promise<Reads<string[]>> {
  const read = async (table: Table) =>
    sortedIds(
      await tx.unsafe<{ id: string }[]>(
        `select id from public.${table} where ${rules[table]}`,
      ),
    );
  return {
    requests: await read("requests"),
    request_transitions: await read("request_transitions"),
    handoffs: await read("handoffs"),
  };
}

const NO_OWN_RULE: Reads<string> = {
  requests: "true",
  request_transitions: "true",
  handoffs: "true",
};

async function readAsTenant(tx: TransactionSql) {
  await tx`set local role nech_tenant`;
  const now = await readTables(tx, NO_OWN_RULE);
  await tx`reset role`;
  return now;
}

async function readWithBothRules(tx: TransactionSql, caller: Caller) {
  await becomeCaller(tx, caller);
  return {
    now: await readAsTenant(tx),
    before: await readTables(tx, RULE_BEFORE_ADR_0055),
  };
}

function toLabels(
  reads: Reads<readonly string[]>,
  labels: ReadonlyMap<string, string>,
): Reads<readonly string[]> {
  const name = (ids: readonly string[]) =>
    ids.map((id) => labels.get(id) ?? "unknown").toSorted();
  return {
    requests: name(reads.requests),
    request_transitions: name(reads.request_transitions),
    handoffs: name(reads.handoffs),
  };
}
const sorted = (reads: Reads<readonly string[]>) => ({
  requests: reads.requests.toSorted(),
  request_transitions: reads.request_transitions.toSorted(),
  handoffs: reads.handoffs.toSorted(),
});

describe("the rules that decide which Requests and Handoffs a caller reads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 3,
    prepare: false,
    onnotice: () => {},
  });
  let home: WorkspaceWithWork;
  let olga: Caller;
  const labels = new Map<string, string>();

  beforeAll(async () => {
    const [here, other] = await Promise.all([
      buildWithWork(admin),
      buildWithWork(admin),
    ]);
    home = here;
    olga = other.alice.caller;
    for (const [id, label] of home.work) labels.set(id, label);
    for (const [id, label] of other.work)
      labels.set(id, `other Workspace: ${label}`);
  }, 60_000);

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  function callers(): readonly (readonly [
    string,
    Caller,
    Reads<readonly string[]>,
  ])[] {
    const foreign = EVERYTHING_OF_ALICE.map(
      (label) => `other Workspace: ${label}`,
    );
    return [
      ["a person", home.alice.caller, everyTable(EVERYTHING_OF_ALICE)],
      [
        "a person who is not in the vault",
        home.bob.caller,
        everyTable([...GENERAL, "secret", "direct", "group"]),
      ],
      ["an AI", home.ai.caller, everyTable([...GENERAL, "vault"])],
      ["a service", home.service.caller, everyTable([...GENERAL, "group"])],
      [
        "an AI that also reads Approvals",
        home.approver.caller,
        everyTable(GENERAL),
      ],
      [
        "an AI that reads Requests and no Handoffs",
        home.requestReader.caller,
        { ...everyTable(GENERAL), handoffs: [] },
      ],
      [
        "an AI that reads Handoffs and no Requests",
        home.handoffReader.caller,
        { ...NOTHING, handoffs: GENERAL },
      ],
      [
        "a guest with a History Window",
        home.windowGuest.caller,
        everyTable([NEW]),
      ],
      [
        "a guest with a selected Thread",
        home.selectedGuest.caller,
        everyTable(GENERAL),
      ],
      ["a guest of two Channels", home.doubleGuest.caller, everyTable([NEW])],
      [
        "a guest of one Thread",
        home.pinnedGuest.caller,
        everyTable([EARLY, EARLY_TOO]),
      ],
      [
        "a guest with the authorised history",
        home.trustedGuest.caller,
        everyTable(GENERAL),
      ],
      [
        "a guest with the authorised history who reads only Messages",
        home.talkGuest.caller,
        NOTHING,
      ],
      ["a blocked guest", home.blockedGuest.caller, NOTHING],
      ["a revoked guest", home.revokedGuest.caller, NOTHING],
      ["a person of one Channel", home.carol.caller, everyTable([LOBBY])],
      ["an AI with no scope to read", home.mute.caller, NOTHING],
      ["an Adapter session", home.linked.caller, NOTHING],
      ["an Adapter session with no live link", home.unlinked.caller, NOTHING],
      ["a revoked person", home.removed.caller, NOTHING],
      [
        "a person who left a private Channel",
        home.left.caller,
        everyTable(GENERAL),
      ],
      ["an AI with an expired token", home.expired.caller, NOTHING],
      ["an AI with a revoked Connection", home.disconnected.caller, NOTHING],
      ["a person of a different Workspace", olga, everyTable(foreign)],
      [
        "a person of a different Workspace who names this one",
        { ...olga, workspace_id: home.ws },
        NOTHING,
      ],
      [
        "a person of this Workspace who names a different one",
        { ...home.alice.caller, workspace_id: olga.workspace_id ?? "" },
        NOTHING,
      ],
      [
        "an AI that calls itself a person",
        { ...home.ai.caller, principal_kind: "human" },
        NOTHING,
      ],
      [
        "a guest who calls itself a person",
        { ...home.windowGuest.caller, principal_kind: "human" },
        NOTHING,
      ],
      [
        "a caller of an unknown kind",
        { ...home.alice.caller, principal_kind: "oversight-reader" },
        NOTHING,
      ],
      ["no caller", {}, NOTHING],
    ];
  }

  test("[control:work-read-same] each kind of caller reads the same Requests, transitions and Handoffs as before ADR 0055", async () => {
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const [name, caller, expected] of callers()) {
        const { now, before } = await readWithBothRules(tx, caller);
        expect({ name, ...now }).toEqual({ name, ...before });
        expect({ name, ...toLabels(now, labels) }).toEqual({
          name,
          ...sorted(expected),
        });
      }
    });
  }, 30_000);

  test("[control:work-read-null] an empty or broken setting never opens a row", async () => {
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
    ];
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const reader of readers) {
        const complete = await readWithBothRules(tx, reader);
        for (const table of TABLES) expect(complete.now[table]).not.toEqual([]);
        for (const claim of CLAIMS)
          for (const value of ["", "not-a-value"]) {
            const { now, before } = await readWithBothRules(tx, {
              ...reader,
              [claim]: value,
            });
            expect({ claim, value, ...now }).toEqual({
              claim,
              value,
              ...before,
            });
            for (const table of TABLES)
              expect(complete.now[table]).toEqual(
                expect.arrayContaining(now[table]),
              );
            if (required[reader.principal_kind]?.includes(claim))
              expect({ claim, value, ...now }).toEqual({
                claim,
                value,
                ...NOTHING,
              });
          }
      }
    });
  }, 60_000);

  test("[control:work-read-no-setting] a session with no setting at all reads nothing", async () => {
    const fresh = postgres(ADMIN_URL, { max: 1, prepare: false });
    try {
      const reads = await fresh.begin(async (tx) => {
        const [setting] =
          await tx`select current_setting('nech.workspace_id', true) as value`;
        expect(setting?.value).toBeNull();
        return readAsTenant(tx);
      });
      expect(reads).toEqual({ ...NOTHING });
    } finally {
      await fresh.end({ timeout: 5 });
    }
  });

  test("[control:work-read-changed-setting] a guest who changes the caller inside a running statement reads no row outside the History Window", async () => {
    const newestFirst: Reads<string> = {
      requests: "created_at desc, id desc",
      request_transitions: "request_id, seq",
      handoffs: "created_at desc, id desc",
    };
    const changes: readonly (readonly [Claim, string])[] = [
      ["principal_kind", "human"],
      ["participant_id", home.alice.id],
      ["contact_id", home.selectedGuest.contact],
    ];
    for (const [claim, value] of changes)
      for (const table of TABLES)
        await admin.begin(async (tx) => {
          await becomeCaller(tx, home.windowGuest.caller);
          await tx`set local enable_sort = off`;
          await tx`set local enable_seqscan = off`;
          await tx`set local enable_bitmapscan = off`;
          await tx`set local role nech_tenant`;
          const rows = await tx.unsafe<{ id: string }[]>(
            `select id, set_config($1, $2, true) from public.${table}
             where workspace_id = $3 and conversation_id = $4 order by ${newestFirst[table]}`,
            [`nech.${claim}`, value, home.ws, home.general],
          );
          expect({
            claim,
            table,
            reads: [...new Set(rows.map(({ id }) => labels.get(id)))],
          }).toEqual({ claim, table, reads: [NEW] });
        });
  });

  test("[control:work-read-one-call] in a statement with two callers, each row is one that one of them reads alone", async () => {
    const everyone = callers().map(([, caller]) => caller);
    const withOneOther = (caller: Caller): readonly Caller[] =>
      CLAIMS.flatMap((claim) =>
        [...new Set(["", ...everyone.map((other) => other[claim] ?? "")])].map(
          (value) => ({ ...caller, [claim]: value }),
        ),
      );
    const guests = [home.windowGuest.caller, home.doubleGuest.caller];
    const pairs = [
      ...everyone.flatMap((first) =>
        everyone.map((second) => [first, second] as const),
      ),
      ...guests.flatMap((first) =>
        withOneOther(first).map((second) => [first, second] as const),
      ),
    ];
    const setClaims = (caller: Caller) =>
      CLAIMS.map(
        (claim) =>
          `set_config('nech.${claim}', '${caller[claim] ?? ""}', true)`,
      ).join(" || ");
    const early = [...home.work]
      .filter(([, label]) => label === EARLY)
      .map(([id]) => id);
    await admin.begin("isolation level repeatable read", async (tx) => {
      const known = new Map<string, Reads<string[]>>();
      const readAlone = async (caller: Caller) => {
        const key = JSON.stringify(caller);
        const reads =
          known.get(key) ?? (await readWithBothRules(tx, caller)).before;
        known.set(key, reads);
        return reads;
      };
      let statements = 0;
      for (const [first, second] of pairs) {
        const firstReads = await readAlone(first);
        const secondReads = await readAlone(second);
        for (const table of TABLES) {
          if (firstReads[table].length === 0) continue;
          const alone = new Set([...firstReads[table], ...secondReads[table]]);
          await tx`set local role nech_tenant`;
          const rows = await tx.unsafe<{ id: string }[]>(`
            select found.id
            from (values (1), (2), (3), (4)) step(n)
            cross join lateral (
              select case step.n % 2 when 1 then ${setClaims(first)} else ${setClaims(second)} end as done
              offset 0
            ) named
            cross join lateral (
              select id from public.${table}
              where named.done is not null
                and step.n = case
                  when conversation_id = '${home.lobby}' then 2
                  when id = any('{${early.join(",")}}') then 3
                  when conversation_id = '${home.general}' then 4
                  else 1 end
              offset 0
            ) found`);
          await tx`reset role`;
          statements += 1;
          expect({
            first,
            second,
            table,
            others: rows
              .filter(({ id }) => !alone.has(id))
              .map(({ id }) => labels.get(id)),
          }).toEqual({ first, second, table, others: [] });
        }
      }
      expect(statements).toBeGreaterThan(1_000);
    });
  }, 120_000);

  test("[control:work-read-policy] one select policy decides for the tenant role, and for no other command", async () => {
    const policies = await admin`
      select tablename as table, cmd, roles::text, permissive from pg_policies
      where schemaname = 'public' and tablename = any(${[...TABLES]}) and 'nech_tenant' = any(roles)
      order by tablename`;
    expect([...policies]).toEqual(
      TABLES.toSorted().map((table) => ({
        table,
        cmd: "SELECT",
        roles: "{nech_tenant}",
        permissive: "PERMISSIVE",
      })),
    );
  });

  test("[control:work-read-once] the number of questions about the caller does not grow with the rows", async () => {
    const countQuestions = async (tx: TransactionSql) =>
      new Map(
        (
          await tx<{ name: string; calls: number }[]>`
            select funcname as name, calls::int from pg_stat_xact_user_functions
            where funcname in ('is_conversation_member', 'member_conversation_ids', 'has_scope')`
        ).map(({ name, calls }) => [name, calls]),
      );
    const readers = {
      requests: home.requestReader,
      request_transitions: home.requestReader,
      handoffs: home.handoffReader,
    };
    for (const table of TABLES) {
      const asked = await admin.begin(async (tx) => {
        await becomeCaller(tx, readers[table].caller);
        await tx`set local track_functions = 'all'`;
        const before = await countQuestions(tx);
        await tx`set local role nech_tenant`;
        const rows = await tx.unsafe(`select id from public.${table}`);
        expect(rows.length).toBe(everyTable(GENERAL)[table].length);
        await tx`reset role`;
        const after = await countQuestions(tx);
        const times = (name: string) =>
          (after.get(name) ?? 0) - (before.get(name) ?? 0);
        return {
          conversations: times("member_conversation_ids"),
          scope: times("has_scope"),
          eachRow: times("is_conversation_member"),
        };
      });
      expect({ table, ...asked }).toEqual({
        table,
        conversations: 2,
        scope: 2,
        eachRow: 0,
      });
    }
  });

  test("[control:work-read-end] an access that ends stops the read in the next statement of an open transaction", async () => {
    const ending = await buildWithWork(admin);
    const cases: readonly (readonly [
      string,
      Caller,
      () => PromiseLike<unknown>,
      Reads<readonly string[]>,
    ])[] = [
      [
        "the membership of a person ends",
        ending.alice.caller,
        () => admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
          where conversation_id = ${ending.vault} and participant_id = ${ending.alice.id}`,
        everyTable(EVERYTHING_OF_ALICE.filter((label) => label !== "vault")),
      ],
      [
        "the membership of a guest ends",
        ending.selectedGuest.caller,
        () => admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
          where conversation_id = ${ending.general} and participant_id = ${ending.selectedGuest.id}`,
        NOTHING,
      ],
      [
        "an admin blocks a guest",
        ending.windowGuest.caller,
        () =>
          admin`update public.contacts set status = 'blocked', blocked_at = now() where id = ${ending.windowGuest.contact}`,
        NOTHING,
      ],
      [
        "the token of an AI ends",
        ending.ai.caller,
        () =>
          admin`update private.credentials set revoked_at = now() where id = ${ending.ai.credential}`,
        NOTHING,
      ],
      [
        "the scope for Handoffs ends",
        ending.approver.caller,
        () =>
          admin`update private.credentials set scopes = array['requests:read'] where id = ${ending.approver.credential}`,
        { ...everyTable(GENERAL), handoffs: [] },
      ],
      [
        "the Connection of a service ends",
        ending.service.caller,
        () =>
          admin`update public.connections set status = 'revoked', revoked_at = now() where id = ${ending.service.connection}`,
        NOTHING,
      ],
      [
        "a person leaves the Workspace",
        ending.bob.caller,
        () =>
          admin`update public.participants set revoked_at = now() where id = ${ending.bob.id}`,
        NOTHING,
      ],
    ];
    for (const [name, caller, end, rest] of cases)
      await admin.begin("isolation level read committed", async (open) => {
        await becomeCaller(open, caller);
        await open`set local role nech_tenant`;
        await open`set local plan_cache_mode = force_generic_plan`;
        for (const table of TABLES)
          await open.unsafe(
            `prepare read_${table} as select id from public.${table}`,
          );
        const execute = async (table: Table) =>
          sortedIds(
            await open.unsafe<{ id: string }[]>(`execute read_${table}`),
          );
        const readAll = async () => ({
          requests: await execute("requests"),
          request_transitions: await execute("request_transitions"),
          handoffs: await execute("handoffs"),
        });
        const first = await readAll();
        expect({
          name,
          more: first.handoffs.length > rest.handoffs.length,
        }).toEqual({ name, more: true });
        await end();
        expect({
          name,
          ...toLabels(await readAll(), ending.work),
        }).toEqual({ name, ...sorted(rest) });
        for (const table of TABLES)
          await open.unsafe(`deallocate read_${table}`);
        const { now, before } = await admin.begin((tx) =>
          readWithBothRules(tx, caller),
        );
        expect({ name, ...now }).toEqual({ name, ...before });
      });
  }, 60_000);
});

test("[control:work-read-no-deadlock] the migrations and a page that reads the three tables in any order never wait for each other", async () => {
  await withMigrationDatabase(async (db, name, files, apply) => {
    const isWorkRule = (file: string) => /^20270112\d{6}_/.test(file);
    const rules = files.filter(isWorkRule);
    for (const file of files.filter((each) => each < (rules[0] ?? "")))
      await apply(file);
    const page = postgres(databaseUrl(ADMIN_URL, name), { max: 1 });
    const observer = postgres(ADMIN_URL, { max: 1 });
    try {
      const outcomes: { order: string; failed: string[] }[] = [];
      for (const order of ORDERS_OF_A_PAGE) {
        const failed: string[] = [];
        const note = (who: string) => (error: unknown) => {
          failed.push(`${who}: ${String(error)}`);
        };
        let isMigrated = false;
        const migrate = async () => {
          for (const file of rules) await apply(file);
        };
        let migration: Promise<void> | undefined;
        await page
          .begin(async (tx) => {
            for (const [step, table] of order.entries()) {
              await tx`select count(*) from ${tx(`public.${table}`)}`;
              if (step > 0) continue;
              migration = migrate()
                .catch(note("migration"))
                .finally(() => {
                  isMigrated = true;
                });
              for (let isWaiting = false; !isMigrated && !isWaiting;) {
                const [waiting] = await observer<{ count: number }[]>`
                  select count(*)::int as count from pg_stat_activity
                  where datname = ${name} and wait_event_type = 'Lock'`;
                isWaiting = (waiting?.count ?? 0) > 0;
                await Bun.sleep(10);
              }
            }
          })
          .catch(note("page"));
        await migration;
        outcomes.push({ order: order.join(", "), failed });
      }
      expect(rules.length).toBeGreaterThan(0);
      expect(outcomes).toEqual(
        ORDERS_OF_A_PAGE.map((order) => ({
          order: order.join(", "),
          failed: [],
        })),
      );
    } finally {
      await page.end();
      await observer.end();
    }
  });
}, 60_000);
