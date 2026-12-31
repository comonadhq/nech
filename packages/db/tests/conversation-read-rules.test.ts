import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres, { type Sql, type TransactionSql } from "postgres";
import {
  becomeCaller,
  buildWorkspace,
  CLAIMS,
  sortedIds,
  type Caller,
  type Claim,
} from "./read-rule-callers";
import { ADMIN_URL, REPO_ROOT } from "./test-env";

const TABLES = ["conversations", "channels", "conversation_members"] as const;
type Table = (typeof TABLES)[number];
type Reads<T> = Readonly<Record<Table, T>>;

const ROW_ID: Reads<string> = {
  conversations: "id::text",
  channels: "conversation_id::text",
  conversation_members: "conversation_id::text || ':' || participant_id::text",
};

const RULE_BEFORE_ADR_0066: Reads<string> = {
  conversations: "private.is_conversation_member(workspace_id, id)",
  channels: "private.is_conversation_member(workspace_id, conversation_id)",
  conversation_members: `
    private.is_conversation_member(workspace_id, conversation_id)
    or (workspace_id = private.current_workspace_id()
        and private.is_active_principal()
        and (participant_id = private.current_participant_id()
             or private.can_manage_channel(workspace_id, conversation_id)))`,
};

const NO_OWN_RULE: Reads<string> = {
  conversations: "true",
  channels: "true",
  conversation_members: "true",
};

const NOTHING: Reads<string[]> = {
  conversations: [],
  channels: [],
  conversation_members: [],
};

const PEOPLE = {
  general: [
    "alice",
    "bob",
    "claude",
    "codex",
    "disconnected",
    "double",
    "expired",
    "linked",
    "left",
    "nightly",
    "owner",
    "pinned",
    "removed",
    "revoked",
    "blocked",
    "selected",
    "sender-only",
    "trusted",
    "unlinked",
    "window",
  ],
  vault: ["alice", "codex", "linked", "left"],
  lobby: ["alice", "carol", "double"],
  secret: ["bob"],
  archived: ["alice"],
  direct: ["alice", "bob"],
  group: ["alice", "bob", "nightly"],
  club: ["bob"],
  room: ["keeper", "carol", "codex"],
} as const;
type Name = keyof typeof PEOPLE;
const WITHOUT_CHANNEL: readonly Name[] = ["direct", "group"];

const everyoneIn = (...names: readonly Name[]) =>
  names.flatMap((name) => PEOPLE[name].map((handle) => `${name}: ${handle}`));

function sees(
  names: readonly Name[],
  moreMembers: readonly string[] = [],
): Reads<readonly string[]> {
  return {
    conversations: names,
    channels: names.filter((name) => !WITHOUT_CHANNEL.includes(name)),
    conversation_members: [...everyoneIn(...names), ...moreMembers],
  };
}

const CHATS_OF_ALICE = [
  "general",
  "vault",
  "lobby",
  "archived",
  "direct",
  "group",
] as const;

async function buildWithChannels(admin: Sql) {
  const workspace = await buildWorkspace(admin);
  const { ws, bob, carol, ai } = workspace;
  const owner = await workspace.person("owner", { role: "owner" });
  const keeper = await workspace.program("agent", "keeper", [
    "messages:read",
    "channels:write",
  ]);
  const club = await workspace.conversation("public_channel", [bob]);
  const room = await workspace.conversation("private_channel", [
    keeper,
    carol,
    ai,
  ]);
  await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
    values (${ws}, ${workspace.general}, ${owner.id}, 'member', 'authorised', 0)`;
  await admin`update public.conversation_members set role = 'owner'
    where conversation_id = ${room} and participant_id = ${keeper.id}`;
  await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
    where conversation_id = ${room} and participant_id = ${ai.id}`;

  const ids: Readonly<Record<Name, string>> = {
    general: workspace.general,
    vault: workspace.vault,
    lobby: workspace.lobby,
    secret: workspace.secret,
    archived: workspace.archived,
    direct: workspace.direct,
    group: workspace.group,
    club,
    room,
  };
  const labels = new Map<string, string>();
  for (const [name, id] of Object.entries(ids)) {
    labels.set(id, name);
    if (WITHOUT_CHANNEL.some((other) => other === name)) continue;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${ws}, ${name}, ${name})`;
  }
  const members = await admin<{ id: string; handle: string; chat: string }[]>`
    select cm.conversation_id::text || ':' || cm.participant_id::text as id, p.handle, cm.conversation_id as chat
    from public.conversation_members cm join public.participants p on p.id = cm.participant_id
    where cm.workspace_id = ${ws}`;
  for (const { id, handle, chat } of members)
    labels.set(id, `${labels.get(chat)}: ${handle}`);
  return { ...workspace, owner, keeper, club, room, rows: labels };
}
type WorkspaceWithChannels = Awaited<ReturnType<typeof buildWithChannels>>;

async function readTables(
  tx: TransactionSql,
  rules: Reads<string>,
): Promise<Reads<string[]>> {
  const read = async (table: Table) =>
    sortedIds(
      await tx.unsafe<{ id: string }[]>(
        `select ${ROW_ID[table]} as id from public.${table} where ${rules[table]}`,
      ),
    );
  return {
    conversations: await read("conversations"),
    channels: await read("channels"),
    conversation_members: await read("conversation_members"),
  };
}

async function readAsTenant(tx: TransactionSql) {
  await tx`set local role nech_tenant`;
  const now = await readTables(tx, NO_OWN_RULE);
  await tx`reset role`;
  return now;
}

async function readWithBothRules(
  tx: TransactionSql,
  caller: Caller,
  workspaceIds: readonly string[],
) {
  await becomeCaller(tx, caller);
  const inWorkspaces = `workspace_id = any('{${workspaceIds.join(",")}}')`;
  const before = (table: Table) =>
    `${inWorkspaces} and (${RULE_BEFORE_ADR_0066[table]})`;
  return {
    now: await readAsTenant(tx),
    before: await readTables(tx, {
      conversations: before("conversations"),
      channels: before("channels"),
      conversation_members: before("conversation_members"),
    }),
  };
}

async function countQuestions(
  tx: TransactionSql,
  caller: Caller,
  read: () => PromiseLike<{ readonly length: number }>,
) {
  const count = async () =>
    new Map(
      (
        await tx<{ name: string; calls: number }[]>`
          select funcname as name, calls::int from pg_stat_xact_user_functions
          where funcname in ('is_conversation_member', 'member_conversation_ids', 'can_manage_channel')`
      ).map(({ name, calls }) => [name, calls]),
    );
  await becomeCaller(tx, caller);
  await tx`set local track_functions = 'all'`;
  const before = await count();
  await tx`set local role nech_tenant`;
  const { length: rows } = await read();
  await tx`reset role`;
  const after = await count();
  const times = (name: string) =>
    (after.get(name) ?? 0) - (before.get(name) ?? 0);
  return {
    rows,
    list: times("member_conversation_ids"),
    member: times("is_conversation_member"),
    manager: times("can_manage_channel"),
  };
}

const mapReads = (
  reads: Reads<readonly string[]>,
  change: (row: string) => string,
): Reads<readonly string[]> => ({
  conversations: reads.conversations.map(change).toSorted(),
  channels: reads.channels.map(change).toSorted(),
  conversation_members: reads.conversation_members.map(change).toSorted(),
});

describe("the rules that decide which Conversations, Channels and members a caller reads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 3,
    prepare: false,
    onnotice: () => {},
  });
  let home: WorkspaceWithChannels;
  let olga: Caller;
  let workspaceIds: readonly string[] = [];
  const labels = new Map<string, string>();
  const readBoth = (tx: TransactionSql, caller: Caller) =>
    readWithBothRules(tx, caller, workspaceIds);
  const toLabels = (reads: Reads<readonly string[]>) =>
    mapReads(reads, (id) => labels.get(id) ?? "unknown");

  beforeAll(async () => {
    const [here, other] = await Promise.all([
      buildWithChannels(admin),
      buildWithChannels(admin),
    ]);
    home = here;
    olga = other.alice.caller;
    workspaceIds = [here.ws, other.ws];
    for (const [id, label] of home.rows) labels.set(id, label);
    for (const [id, label] of other.rows) labels.set(id, `other ${label}`);
  }, 60_000);

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  function callers(): readonly (readonly [
    string,
    Caller,
    Reads<readonly string[]>,
  ])[] {
    const general = sees(["general"]);
    const alice = sees(CHATS_OF_ALICE, everyoneIn("club"));
    return [
      [
        "an owner, who also sees the members of each public Channel",
        home.owner.caller,
        sees(["general"], everyoneIn("lobby", "club")),
      ],
      [
        "an admin, who also sees the members of each public Channel",
        home.alice.caller,
        alice,
      ],
      [
        "a member",
        home.bob.caller,
        sees(["general", "secret", "direct", "group", "club"]),
      ],
      [
        "a member of one public and one private Channel",
        home.carol.caller,
        sees(["lobby", "room"]),
      ],
      [
        "a person who left a private Channel and keeps the own row",
        home.left.caller,
        sees(["general"], ["vault: left"]),
      ],
      [
        "an AI that somebody removed from a private Channel",
        home.ai.caller,
        sees(["general", "vault"], ["room: codex"]),
      ],
      ["an AI that owns a private Channel", home.keeper.caller, sees(["room"])],
      ["an AI with no scope to read", home.silent.caller, general],
      ["a service", home.service.caller, sees(["general", "group"])],
      ["a guest", home.windowGuest.caller, general],
      ["a guest of one Thread", home.pinnedGuest.caller, general],
      [
        "a guest of two Channels",
        home.doubleGuest.caller,
        sees(["general", "lobby"]),
      ],
      ["a blocked guest", home.blockedGuest.caller, NOTHING],
      ["a revoked guest", home.revokedGuest.caller, NOTHING],
      ["a revoked person", home.removed.caller, NOTHING],
      ["an Adapter session", home.linked.caller, sees(["general", "vault"])],
      ["an Adapter session with no live link", home.unlinked.caller, NOTHING],
      ["an AI with an expired token", home.expired.caller, NOTHING],
      ["an AI with a revoked Connection", home.disconnected.caller, NOTHING],
      [
        "an admin of a different Workspace",
        olga,
        mapReads(alice, (label) => `other ${label}`),
      ],
      [
        "an admin of a different Workspace who names this one",
        { ...olga, workspace_id: home.ws },
        NOTHING,
      ],
      [
        "an admin of this Workspace who names a different one",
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

  test("[control:conversation-read-same] each kind of caller reads the same Conversations, Channels and members as before ADR 0066", async () => {
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const [name, caller, expected] of callers()) {
        const { now, before } = await readBoth(tx, caller);
        expect({ name, ...now }).toEqual({ name, ...before });
        expect({ name, ...toLabels(now) }).toEqual({
          name,
          ...mapReads(expected, (label) => label),
        });
      }
    });
  }, 30_000);

  test("[control:conversation-read-null] an empty or broken setting never opens a row", async () => {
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
      home.keeper.caller,
      home.service.caller,
      home.windowGuest.caller,
      home.linked.caller,
    ];
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const reader of readers) {
        const complete = await readBoth(tx, reader);
        for (const table of TABLES) expect(complete.now[table]).not.toEqual([]);
        for (const claim of CLAIMS)
          for (const value of ["", "not-a-value"]) {
            const { now, before } = await readBoth(tx, {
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

  test("[control:conversation-read-no-setting] a session with no setting at all reads nothing", async () => {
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

  test("[control:conversation-read-two-callers] in a statement with two callers, each row is one that one of them reads alone", async () => {
    const everyone = callers().map(([, caller]) => caller);
    const withOneOther = (caller: Caller): readonly Caller[] =>
      CLAIMS.flatMap((claim) =>
        [...new Set(["", ...everyone.map((other) => other[claim] ?? "")])].map(
          (value) => ({ ...caller, [claim]: value }),
        ),
      );
    const pairs = [
      ...everyone.flatMap((first) =>
        everyone.map((second) => [first, second] as const),
      ),
      ...[home.windowGuest.caller, home.left.caller].flatMap((first) =>
        withOneOther(first).map((second) => [first, second] as const),
      ),
    ];
    const setClaims = (caller: Caller) =>
      CLAIMS.map(
        (claim) =>
          `set_config('nech.${claim}', '${caller[claim] ?? ""}', true)`,
      ).join(" || ");
    const column: Reads<string> = {
      conversations: "id",
      channels: "conversation_id",
      conversation_members: "conversation_id",
    };
    await admin.begin("isolation level repeatable read", async (tx) => {
      const known = new Map<string, Reads<string[]>>();
      const readAlone = async (caller: Caller) => {
        const key = JSON.stringify(caller);
        const reads = known.get(key) ?? (await readBoth(tx, caller)).before;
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
              select ${ROW_ID[table]} as id from public.${table}
              where named.done is not null
                and step.n = case
                  when ${column[table]} = any('{${home.lobby},${home.club}}') then 2
                  when ${column[table]} = '${home.vault}' then 3
                  when ${column[table]} = '${home.general}' then 4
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

  test("[control:conversation-read-new-chat] a person who makes a direct chat adds each member with a statement of its own", async () => {
    const chat = randomUUID();
    const values = (participantId: string) =>
      `('${home.ws}', '${chat}', '${participantId}', '${participantId === home.alice.id ? "owner" : "member"}')`;
    const add = (...participantIds: readonly string[]) =>
      `insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
       values ${participantIds.map(values).join(", ")} returning participant_id`;
    const results = await admin.begin(async (tx) => {
      await becomeCaller(tx, home.alice.caller);
      await tx`set local role nech_tenant`;
      await tx`insert into public.conversations (id, workspace_id, kind, created_by_participant_id)
        values (${chat}, ${home.ws}, 'group_dm', ${home.alice.id})`;
      const together = await tx
        .savepoint((inner) => inner.unsafe(add(home.alice.id, home.carol.id)))
        .then(
          () => "added",
          (error: unknown) =>
            error instanceof postgres.PostgresError ? error.code : "unknown",
        );
      const own = await tx.unsafe(add(home.alice.id));
      const other = await tx.unsafe(add(home.carol.id));
      await tx`reset role`;
      await tx`delete from public.conversations where id = ${chat}`;
      return { together, own: own.length, other: other.length };
    });
    expect(results).toEqual({ together: "42501", own: 1, other: 1 });
  });

  test("[control:conversation-read-policy] each tenant read needs both membership and the sandbox policy", async () => {
    const policies = await admin`
      select tablename as table, policyname as policy, permissive, cmd from pg_policies
      where schemaname = 'public' and tablename = any(${[...TABLES]})
        and ('nech_tenant' = any(roles) or 'public' = any(roles)) and cmd in ('SELECT', 'ALL')
      order by tablename, permissive`;
    expect([...policies]).toEqual(
      TABLES.toSorted().flatMap((table) => [
        {
          table,
          policy: `${table}_select_member`,
          permissive: "PERMISSIVE",
          cmd: "SELECT",
        },
        {
          table,
          policy: "sandbox_access",
          permissive: "RESTRICTIVE",
          cmd: "ALL",
        },
      ]),
    );
  });

  test("[control:conversation-read-one-lock] each migration of the read rules locks one table, so it never waits for a page that waits for it", async () => {
    for (const [migration, table] of [
      ["20270115000300_conversation_read_rule", "conversations"],
      ["20270115000400_channel_read_rule", "channels"],
      ["20270115000500_conversation_member_read_rule", "conversation_members"],
    ]) {
      const statements = readFileSync(
        join(
          REPO_ROOT,
          `packages/supabase/supabase/migrations/${migration}.sql`,
        ),
        "utf8",
      );
      const undone = new Error("undo the migration");
      let locked: readonly string[] = [];
      await admin
        .begin(async (tx) => {
          await tx.unsafe(statements);
          const rows = await tx<{ name: string }[]>`
            select c.relname as name from pg_locks l join pg_class c on c.oid = l.relation
            where l.pid = pg_backend_pid() and l.mode = 'AccessExclusiveLock' and c.relkind = 'r'`;
          locked = rows.map(({ name }) => name);
          throw undone;
        })
        .catch((error: unknown) => {
          if (error !== undone) throw error;
        });
      expect({ migration, locked }).toEqual({
        migration,
        locked: [table ?? ""],
      });
    }
  });

  test("[control:conversation-read-once] the number of questions about the caller does not grow with the rows", async () => {
    const chats = [home.general, home.group];
    const rowsOf: Reads<number> = {
      conversations: 2,
      channels: 1,
      conversation_members: everyoneIn("general", "group").length,
    };
    for (const table of TABLES) {
      const asked = await admin.begin((tx) =>
        countQuestions(tx, home.alice.caller, () =>
          tx.unsafe(
            `select 1 from public.${table} where ${table === "conversations" ? "id" : "conversation_id"} = any($1)`,
            [chats],
          ),
        ),
      );
      expect({ table, ...asked }).toEqual({
        table,
        rows: rowsOf[table],
        list: 1,
        member: 0,
        manager: 0,
      });
    }
  });

  test("[control:conversation-read-new-workspace] in a new Workspace with no statistics, the read of Home asks one time for each of its three tables", async () => {
    const chats = 60;
    const undone = new Error("undo the new chats");
    let asked: unknown;
    await admin
      .begin(async (tx) => {
        const { ws, bob } = await buildWorkspace(tx);
        await tx`delete from public.conversation_members where participant_id = ${bob.id}`;
        await tx`
          with made as (
            insert into public.conversations (workspace_id, kind, created_by_participant_id)
            select ${ws}, 'public_channel', ${bob.id} from generate_series(1, ${chats}) returning id
          ), named as (
            insert into public.channels (conversation_id, workspace_id, slug, name)
            select id, ${ws}, 'chat-' || id, 'chat' from made returning conversation_id
          )
          insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
          select ${ws}, id, ${bob.id}, 'member' from made`;
        asked = await countQuestions(
          tx,
          bob.caller,
          () => tx`
            select c.id, ch.slug from public.conversation_members cm
            join public.conversations c on c.workspace_id = cm.workspace_id and c.id = cm.conversation_id
            left join public.channels ch on ch.workspace_id = c.workspace_id and ch.conversation_id = c.id
            where cm.workspace_id = ${ws} and cm.participant_id = ${bob.id} and cm.revoked_at is null`,
        );
        throw undone;
      })
      .catch((error: unknown) => {
        if (error !== undone) throw error;
      });
    expect(asked).toEqual({ rows: chats, list: 3, member: 0, manager: 0 });
  });

  test("[control:conversation-read-end] an access that ends stops the read in the next statement of an open transaction", async () => {
    const ending = await buildWithChannels(admin);
    const endingLabels = (reads: Reads<readonly string[]>) =>
      mapReads(reads, (id) => ending.rows.get(id) ?? "unknown");
    const cases: readonly (readonly [
      string,
      Caller,
      () => PromiseLike<unknown>,
      Reads<readonly string[]>,
    ])[] = [
      [
        "the membership of a person ends, and only the own row stays",
        ending.alice.caller,
        () => admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
          where conversation_id = ${ending.vault} and participant_id = ${ending.alice.id}`,
        sees(
          CHATS_OF_ALICE.filter((name) => name !== "vault"),
          [...everyoneIn("club"), "vault: alice"],
        ),
      ],
      [
        "an owner becomes a member",
        ending.owner.caller,
        () =>
          admin`update public.participants set role = 'member' where id = ${ending.owner.id}`,
        sees(["general"]),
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
            `prepare read_${table} as select ${ROW_ID[table]} as id from public.${table}`,
          );
        const execute = async (table: Table) =>
          sortedIds(
            await open.unsafe<{ id: string }[]>(`execute read_${table}`),
          );
        const readAll = async () => ({
          conversations: await execute("conversations"),
          channels: await execute("channels"),
          conversation_members: await execute("conversation_members"),
        });
        const first = await readAll();
        expect({
          name,
          more:
            first.conversation_members.length >
            rest.conversation_members.length,
        }).toEqual({ name, more: true });
        await end();
        expect({ name, ...endingLabels(await readAll()) }).toEqual({
          name,
          ...mapReads(rest, (label) => label),
        });
        for (const table of TABLES)
          await open.unsafe(`deallocate read_${table}`);
        const { now, before } = await admin.begin((tx) =>
          readWithBothRules(tx, caller, [ending.ws]),
        );
        expect({ name, ...now }).toEqual({ name, ...before });
      });
  }, 60_000);
});
