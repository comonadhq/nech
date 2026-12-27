import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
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

const TABLES = [
  "memory_records",
  "knowledge_requests",
  "knowledge_responses",
] as const;
type Table = (typeof TABLES)[number];
type Reads<T> = Readonly<Record<Table, T>>;

const RULE_BEFORE: Reads<string> = {
  memory_records: `
    workspace_id = private.current_workspace_id()
    and (private.current_principal_kind() = 'human' or private.current_principal_kind() = 'machine')
    and private.has_scope('memory:read')
    and ((scope = 'personal' and owner_participant_id = private.current_participant_id())
      or (scope = 'conversation' and private.is_conversation_member(workspace_id, conversation_id))
      or scope = 'workspace')`,
  knowledge_requests: `
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_knowledge_request_visible_to_principal(workspace_id, conversation_id, id))`,
  knowledge_responses: `
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_knowledge_request_visible_to_principal(workspace_id, conversation_id, knowledge_request_id))`,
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

const READ_SCOPES = ["messages:read", "memory:read", "knowledge:read"];
const HASH = "0".repeat(64);
const EARLY = "general, in the early Thread";
const NEW = "general, after the window opens";
const OF_GUEST = "general, asked by a guest";
const OVER = "general, ended";
const DISPUTED = "general, disputed";
const PROPOSED = "general, proposed";
const SUPERSEDED = "general, superseded";
const PUT_AWAY = "general, archived";
const OPEN = "general, open";
const CANCELLED = "general, cancelled";
const WITH_NO_ANSWER = [OPEN, CANCELLED];
const OTHER_OUTCOMES = ["partial", "unknown", "restricted", "declined"];
const SAID = "general, said in an answer";
const FACTS = ["general", DISPUTED, OVER, PROPOSED, SUPERSEDED, PUT_AWAY, SAID];
const IN_WINDOW = [NEW, OF_GUEST, OVER, ...WITH_NO_ANSWER, ...OTHER_OUTCOMES];
const QUESTIONS = [EARLY, ...IN_WINDOW];
const CHATS_OF_ALICE = ["lobby", "vault", "archived", "direct", "group"];
const ALL = "for all in the Workspace";
const own = (handle: string) => `personal of ${handle}`;

const reads = (
  facts: readonly string[],
  questions: readonly string[],
): Reads<readonly string[]> => ({
  memory_records: facts,
  knowledge_requests: questions,
  knowledge_responses: questions.filter(
    (label) => !WITH_NO_ANSWER.includes(label),
  ),
});
const NOTHING = reads([], []);
const EVERYTHING_OF_ALICE = reads(
  [...FACTS, ...CHATS_OF_ALICE, own("alice"), ALL],
  [...QUESTIONS, ...CHATS_OF_ALICE],
);

async function addKnowledge(admin: Sql, workspace: Workspace, mute: string) {
  const { ws, general, alice, bob, carol, ai, service, windowGuest } =
    workspace;
  const labels = new Map<string, string>();

  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;

    async function remember(
      label: string,
      place:
        | { readonly conversation: string }
        | { readonly owner: string }
        | { readonly workspace: true },
      extra: object = {},
      changes: readonly (readonly [by: string, body: string])[] = [],
    ) {
      const id = randomUUID();
      labels.set(id, label);
      const conversation = "conversation" in place ? place.conversation : null;
      const owner = "owner" in place ? place.owner : null;
      const text = {
        workspace_id: ws,
        scope:
          conversation !== null
            ? "conversation"
            : owner !== null
              ? "personal"
              : "workspace",
        anchor_id: conversation ?? owner ?? ws,
        kind: "fact",
        title: label,
        body: "Body",
      };
      await tx`insert into public.memory_records ${tx({
        ...text,
        id,
        conversation_id: conversation,
        owner_participant_id: owner,
        status: "active",
        ...extra,
      })}`;
      const author = owner ?? alice.id;
      const version = {
        ...text,
        memory_id: id,
        version: 1,
        from_status: null as string | null,
        action: "create",
        status: "active",
        author_participant_id: author,
        author_kind: "human",
      };
      await tx`insert into public.memory_versions ${tx([
        version,
        ...changes.map(([by, body], index) => ({
          ...version,
          version: index + 2,
          from_status: "active",
          action: "update",
          author_participant_id: by,
          body,
        })),
      ])}`;
      return id;
    }

    async function disagree(
      [fact, other]: readonly [string, string],
      reason: string,
    ) {
      await tx`insert into public.memory_conflicts ${tx({
        workspace_id: ws,
        memory_id: fact,
        scope: "workspace",
        anchor_id: ws,
        kind: "fact",
        conflicting_memory_id: other,
        reason,
        claim: `Claim of: ${reason}`,
        opened_version: 1,
        raised_by_participant_id: alice.id,
      })}`;
    }

    async function askAndAnswer(
      label: string,
      conversationId: string,
      from: string,
      to: string,
      { root = null, status = "responded", outcome = "answered" }: Asked = {},
    ) {
      const id = randomUUID();
      const response = randomUUID();
      labels.set(id, label);
      labels.set(response, label);
      const say = async (sender: string) => {
        const message = randomUUID();
        const sequence = (workspace.sequences.get(conversationId) ?? 0) + 1;
        workspace.sequences.set(conversationId, sequence);
        await tx`insert into public.messages ${tx({
          id: message,
          workspace_id: ws,
          conversation_id: conversationId,
          sender_participant_id: sender,
          sequence,
          idempotency_key: message,
          payload_hash: HASH,
          blocks: tx.json([{ type: "text", text: label }]),
          thread_root_message_id: root,
        })}`;
        return message;
      };
      await tx`insert into public.knowledge_requests ${tx({
        id,
        workspace_id: ws,
        conversation_id: conversationId,
        requester_participant_id: from,
        recipient_participant_id: to,
        question: label,
        purpose: "Purpose",
        status,
        origin_message_id: await say(from),
        correlation_id: id,
        expires_at: new Date(Date.now() + 86_400_000),
        terminal_at: status === "open" ? null : new Date(),
        expiry_trigger: status === "expired" ? "sweep" : null,
        create_idempotency_key: id,
        create_payload_hash: HASH,
      })}`;
      if (status === "open" || status === "cancelled") return;
      const hasText = outcome === "answered" || outcome === "partial";
      await tx`insert into public.knowledge_responses ${tx({
        id: response,
        workspace_id: ws,
        conversation_id: conversationId,
        knowledge_request_id: id,
        responder_participant_id: to,
        outcome,
        answer: hasText ? "Answer" : null,
        as_of_at: hasText ? new Date() : null,
        message_id: await say(to),
        idempotency_key: response,
        payload_hash: HASH,
      })}`;
    }

    const fact = await remember("general", { conversation: general }, {}, [
      [bob.id, "Body"],
    ]);
    const disputed = await remember(
      DISPUTED,
      { conversation: general },
      { status: "disputed", current_version: 2, kind: "preference" },
    );
    await remember(
      PROPOSED,
      { conversation: general },
      { status: "proposed", kind: "decision" },
    );
    await remember(
      SUPERSEDED,
      { conversation: general },
      {
        status: "superseded",
        kind: "procedure",
        superseded_by_memory_id: randomUUID(),
        terminal_at: new Date(),
      },
    );
    const putAway = await remember(
      PUT_AWAY,
      { conversation: general },
      { status: "archived", kind: "instruction", terminal_at: new Date() },
    );
    await remember(
      OVER,
      { conversation: general },
      {
        ends_at: new Date(0),
        answer_key: HASH,
        stands_on_message_ids: [randomUUID()],
        answer_message_id: randomUUID(),
      },
      [
        [bob.id, "Body with a new number"],
        [ai.id, "Body with a new number"],
      ],
    );
    const said = await remember(
      SAID,
      { conversation: general },
      { answer_key: HASH, answer_message_id: randomUUID() },
    );
    for (const [handle, id] of [
      ["alice", alice.id],
      ["bob", bob.id],
      ["codex", ai.id],
      ["mute", mute],
      ["window", windowGuest.id],
    ] as const)
      await remember(own(handle), { owner: id });
    const forAll = await remember(ALL, { workspace: true });
    await disagree([disputed, fact], "both in one chat");
    await disagree([putAway, said], "from an archived fact");

    await askAndAnswer(EARLY, general, alice.id, bob.id, {
      root: workspace.earlyRoot,
    });
    await askAndAnswer(NEW, general, bob.id, ai.id);
    await askAndAnswer(OF_GUEST, general, windowGuest.id, ai.id);
    await askAndAnswer(OVER, general, alice.id, ai.id, { status: "expired" });
    await askAndAnswer(OPEN, general, alice.id, ai.id, { status: "open" });
    await askAndAnswer(CANCELLED, general, alice.id, ai.id, {
      status: "cancelled",
    });
    for (const outcome of OTHER_OUTCOMES)
      await askAndAnswer(outcome, general, alice.id, ai.id, { outcome });
    let vault = "";
    for (const [label, conversationId, from, to] of [
      ["lobby", workspace.lobby, alice.id, carol.id],
      ["vault", workspace.vault, alice.id, ai.id],
      ["secret", workspace.secret, bob.id, service.id],
      ["archived", workspace.archived, alice.id, bob.id],
      ["direct", workspace.direct, bob.id, alice.id],
      ["group", workspace.group, bob.id, service.id],
    ] as const) {
      const id = await remember(label, { conversation: conversationId });
      if (label === "lobby") await disagree([forAll, id], "in the lobby");
      if (label === "vault") vault = id;
      if (label === "secret") await disagree([vault, id], "in the secret chat");
      await askAndAnswer(label, conversationId, from, to);
    }
  });
  return labels;
}

interface Asked {
  readonly root?: string | null;
  readonly status?: "open" | "responded" | "cancelled" | "expired";
  readonly outcome?: string;
}

async function build(admin: Sql) {
  const workspace = await buildWorkspace(admin, READ_SCOPES);
  const { ws, general, program } = workspace;
  const mute = await program("agent", "mute", ["messages:send"]);
  const memoryReader = await program("agent", "memory-reader", ["memory:read"]);
  const questionReader = await program("agent", "question-reader", [
    "knowledge:read",
  ]);
  for (const { id } of [mute, memoryReader, questionReader])
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${general}, ${id}, 'member', 'authorised', 0)`;
  return {
    ...workspace,
    talkGuest: await workspace.guest("talk", { mode: "authorised" }, "active", [
      "messages:read",
    ]),
    mute,
    memoryReader,
    questionReader,
    knowledge: await addKnowledge(admin, workspace, mute.id),
  };
}
type Home = Awaited<ReturnType<typeof build>>;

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
    memory_records: await read("memory_records"),
    knowledge_requests: await read("knowledge_requests"),
    knowledge_responses: await read("knowledge_responses"),
  };
}

const NO_OWN_RULE: Reads<string> = {
  memory_records: "true",
  knowledge_requests: "true",
  knowledge_responses: "true",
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
    before: await readTables(tx, RULE_BEFORE),
  };
}

const eachTable = <From, To>(
  all: Reads<From>,
  change: (one: From) => To,
): Reads<To> => ({
  memory_records: change(all.memory_records),
  knowledge_requests: change(all.knowledge_requests),
  knowledge_responses: change(all.knowledge_responses),
});
const toLabels = (
  all: Reads<readonly string[]>,
  labels: ReadonlyMap<string, string>,
) =>
  eachTable(all, (ids) =>
    ids.map((id) => labels.get(id) ?? "unknown").toSorted(),
  );
const sorted = (all: Reads<readonly string[]>) =>
  eachTable(all, (labels) => labels.toSorted());

class Undo extends Error {}

const countQuestions = async (tx: TransactionSql) =>
  new Map(
    (
      await tx<{ name: string; calls: number }[]>`
        select funcname as name, calls::int from pg_stat_xact_user_functions
        where funcname in ('is_conversation_member', 'member_conversation_ids', 'has_scope')`
    ).map(({ name, calls }) => [name, calls]),
  );

const FACT_FUNCTIONS = [
  "open_disagreement",
  "author_of_text",
  "describe_facts",
];
const keptAnswers = readFileSync(
  new URL(
    "../../supabase/supabase/schemas/99zg_kept_answers.sql",
    import.meta.url,
  ),
  "utf8",
);
const FACT_FUNCTIONS_BEFORE = FACT_FUNCTIONS.map((name) => {
  const start = keptAnswers.indexOf(
    `create or replace function private.${name}(`,
  );
  return keptAnswers.slice(start, keptAnswers.indexOf("$$;", start) + 3);
})
  .join("\n")
  .replace(
    new RegExp(`private\\.(${FACT_FUNCTIONS.join("|")})\\(`, "g"),
    "private.$1_before(",
  );

const PAGE_WITH_DISAGREEMENT = `
  with first_fact as (
    update public.memory_records set answer_message_id = id, answer_key = encode(sha256(id::text::bytea), 'hex')
     where id = $1
    returning id
  ), copies as (
    insert into public.memory_records
    select (jsonb_populate_record(r, jsonb_build_object('id', n.id, 'answer_message_id', n.id, 'answer_key', encode(sha256(n.id::text::bytea), 'hex')))).*
      from public.memory_records r cross join (select gen_random_uuid() as id from generate_series(2, $2::int)) n
     where r.id = $1
    returning id
  ), versions as (
    insert into public.memory_versions
    select (jsonb_populate_record(v, jsonb_build_object('memory_id', c.id))).*
      from public.memory_versions v cross join copies c
     where v.memory_id = $1
  )
  select id from first_fact union all select id from copies`;

const COPY_FIFTY: Reads<string> = {
  memory_records: `insert into public.memory_records
    select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid()))).*
      from public.memory_records r cross join generate_series(1, 50)
     where r.conversation_id = $1 and r.title = 'general'`,
  knowledge_requests: `insert into public.knowledge_requests
    select (jsonb_populate_record(k, jsonb_build_object('id', n.id, 'create_idempotency_key', n.id::text))).*
      from public.knowledge_requests k cross join (select gen_random_uuid() as id from generate_series(1, 50)) n
     where k.conversation_id = $1 and k.question = '${NEW}'`,
  knowledge_responses: `insert into public.knowledge_responses
    select (jsonb_populate_record(a, jsonb_build_object('id', n.id, 'knowledge_request_id', n.id, 'message_id', n.id, 'idempotency_key', n.id::text))).*
      from public.knowledge_responses a
      join public.knowledge_requests k on k.id = a.knowledge_request_id
     cross join (select gen_random_uuid() as id from generate_series(1, 50)) n
     where a.conversation_id = $1 and k.question = '${NEW}'`,
};

describe("the rules that decide which Memory Records, questions and answers a caller reads", () => {
  const admin = postgres(ADMIN_URL, {
    max: 3,
    prepare: false,
    onnotice: () => {},
  });
  let home: Home;
  let olga: Caller;
  const labels = new Map<string, string>();

  beforeAll(async () => {
    const [here, other] = await Promise.all([build(admin), build(admin)]);
    home = here;
    olga = other.alice.caller;
    for (const [id, label] of home.knowledge) labels.set(id, label);
    for (const [id, label] of other.knowledge)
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
    return [
      ["a person", home.alice.caller, EVERYTHING_OF_ALICE],
      [
        "a person who is not in the vault",
        home.bob.caller,
        reads(
          [...FACTS, "secret", "direct", "group", own("bob"), ALL],
          [...QUESTIONS, "secret", "direct", "group"],
        ),
      ],
      [
        "an AI",
        home.ai.caller,
        reads([...FACTS, "vault", own("codex"), ALL], [...QUESTIONS, "vault"]),
      ],
      [
        "a service",
        home.service.caller,
        reads([...FACTS, "group", ALL], [...QUESTIONS, "group"]),
      ],
      [
        "an AI that reads Memory and no questions",
        home.memoryReader.caller,
        reads([...FACTS, ALL], []),
      ],
      [
        "an AI that reads questions and no Memory",
        home.questionReader.caller,
        reads([], QUESTIONS),
      ],
      ["an AI with no scope to read", home.mute.caller, NOTHING],
      [
        "a guest with a History Window",
        home.windowGuest.caller,
        reads([], IN_WINDOW),
      ],
      [
        "a guest with a selected Thread",
        home.selectedGuest.caller,
        reads([], QUESTIONS),
      ],
      [
        "a guest of two Channels",
        home.doubleGuest.caller,
        reads([], [...IN_WINDOW, "lobby"]),
      ],
      ["a guest of one Thread", home.pinnedGuest.caller, reads([], [EARLY])],
      [
        "a guest with the authorised history",
        home.trustedGuest.caller,
        reads([], QUESTIONS),
      ],
      [
        "a guest with the authorised history who reads only Messages",
        home.talkGuest.caller,
        NOTHING,
      ],
      ["a blocked guest", home.blockedGuest.caller, NOTHING],
      ["a revoked guest", home.revokedGuest.caller, NOTHING],
      [
        "a person of one Channel",
        home.carol.caller,
        reads(["lobby", ALL], ["lobby"]),
      ],
      [
        "a person who left a private Channel",
        home.left.caller,
        reads([...FACTS, ALL], QUESTIONS),
      ],
      ["an Adapter session", home.linked.caller, NOTHING],
      ["an Adapter session with no live link", home.unlinked.caller, NOTHING],
      ["a revoked person", home.removed.caller, NOTHING],
      ["an AI with an expired token", home.expired.caller, NOTHING],
      ["an AI with a revoked Connection", home.disconnected.caller, NOTHING],
      [
        "a person of a different Workspace",
        olga,
        eachTable(EVERYTHING_OF_ALICE, (all) =>
          all.map((label) => `other Workspace: ${label}`),
        ),
      ],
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
        "an AI that names the person",
        { ...home.ai.caller, participant_id: home.alice.id },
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

  test("[control:knowledge-read-same] each kind of caller reads the same Memory Records, questions and answers as before", async () => {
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

  test("[control:knowledge-read-null] an empty or broken setting never opens a row", async () => {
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
    await admin.begin("isolation level repeatable read", async (tx) => {
      for (const reader of [
        home.alice.caller,
        home.ai.caller,
        home.service.caller,
        home.windowGuest.caller,
      ]) {
        const complete = await readWithBothRules(tx, reader);
        expect(complete.now.knowledge_requests).not.toEqual([]);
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
                memory_records: [],
                knowledge_requests: [],
                knowledge_responses: [],
              });
          }
      }
    });
  }, 60_000);

  test("[control:knowledge-read-no-setting] a session with no setting at all reads nothing", async () => {
    const fresh = postgres(ADMIN_URL, { max: 1, prepare: false });
    try {
      const read = await fresh.begin(async (tx) => {
        const [setting] =
          await tx`select current_setting('nech.workspace_id', true) as value`;
        expect(setting?.value).toBeNull();
        return readAsTenant(tx);
      });
      expect(toLabels(read, labels)).toEqual(sorted(NOTHING));
    } finally {
      await fresh.end({ timeout: 5 });
    }
  });

  test("[control:knowledge-read-one-call] in a statement with two callers, each row is one that one of them reads alone", async () => {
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
      ...[home.windowGuest.caller, home.mute.caller].flatMap((first) =>
        withOneOther(first).map((second) => [first, second] as const),
      ),
      ...withOneOther(home.memoryReader.caller).map(
        (second) => [home.memoryReader.caller, second] as const,
      ),
    ];
    const setClaims = (caller: Caller) =>
      CLAIMS.map(
        (claim) =>
          `set_config('nech.${claim}', '${caller[claim] ?? ""}', true)`,
      ).join(" || ");
    const early = [...home.knowledge]
      .filter(([, label]) => label === EARLY)
      .map(([id]) => id);
    const chatStep = `
      when conversation_id = '${home.lobby}' then 2
      when id = any('{${early.join(",")}}') then 3
      when conversation_id = '${home.general}' then 4`;
    const steps: Reads<string> = {
      memory_records: `when scope = 'personal' then 2 when scope = 'workspace' then 4 ${chatStep}`,
      knowledge_requests: chatStep,
      knowledge_responses: chatStep,
    };
    await admin.begin("isolation level repeatable read", async (tx) => {
      const known = new Map<string, Reads<string[]>>();
      const readAlone = async (caller: Caller) => {
        const key = JSON.stringify(caller);
        const alone =
          known.get(key) ?? (await readWithBothRules(tx, caller)).before;
        known.set(key, alone);
        return alone;
      };
      let statements = 0;
      for (const [first, second] of pairs) {
        const firstReads = await readAlone(first);
        const secondReads = await readAlone(second);
        for (const table of TABLES) {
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
                and step.n = case ${steps[table]} else 1 end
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
      expect(statements).toBeGreaterThan(2_000);
    });
  }, 180_000);

  test("[control:knowledge-read-policy] one select policy decides for the tenant role, and no role of a session reads the tables by itself", async () => {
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
    const readers = await admin<{ role: string; table: string }[]>`
      select role, name as table
        from unnest(array['nech_worker', 'nech_worker_runtime', 'nech_runtime', 'anon', 'authenticated']) as role
       cross join unnest(${[...TABLES]}::text[]) as name
       where has_table_privilege(role, 'public.' || name, 'select')`;
    expect([...readers]).toEqual([]);
  });

  test("[control:knowledge-read-once] the number of questions about the caller does not grow with the rows", async () => {
    const readers = {
      memory_records: home.ai,
      knowledge_requests: home.questionReader,
      knowledge_responses: home.questionReader,
    };
    const expected = {
      memory_records: { conversations: 1, scope: 3, eachRow: 0 },
      knowledge_requests: { conversations: 2, scope: 2, eachRow: 0 },
      knowledge_responses: { conversations: 2, scope: 2, eachRow: 0 },
    };
    for (const table of TABLES)
      await admin
        .begin(async (tx) => {
          const counts: { rows: number; asked: object }[] = [];
          for (const isGrown of [false, true]) {
            if (isGrown) {
              await tx`set local session_replication_role = replica`;
              await tx.unsafe(COPY_FIFTY[table], [home.general]);
              await tx`set local session_replication_role = origin`;
            }
            await becomeCaller(tx, readers[table].caller);
            await tx`set local track_functions = 'all'`;
            const before = await countQuestions(tx);
            await tx`set local role nech_tenant`;
            const rows = await tx.unsafe(`select id from public.${table}`);
            await tx`reset role`;
            const after = await countQuestions(tx);
            const times = (name: string) =>
              (after.get(name) ?? 0) - (before.get(name) ?? 0);
            counts.push({
              rows: rows.length,
              asked: {
                conversations: times("member_conversation_ids"),
                scope: times("has_scope"),
                eachRow: times("is_conversation_member"),
              },
            });
          }
          const [small, grown] = counts;
          expect({
            table,
            more: (grown?.rows ?? 0) - (small?.rows ?? 0),
          }).toEqual({ table, more: 50 });
          expect({ table, asked: small?.asked }).toEqual({
            table,
            asked: expected[table],
          });
          expect(grown?.asked).toEqual(expected[table]);
          throw new Undo();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Undo)) throw error;
        });
  });

  test("[control:facts-same] each kind of caller gets the same author and the same other fact as before", async () => {
    const facts = [...labels.keys()];
    const describeAs = async (tx: TransactionSql, suffix: "" | "_before") =>
      (
        await tx.unsafe<{ found: string }[]>(
          `
          select jsonb_build_object('fact', to_jsonb(d))::text as found from private.describe_facts${suffix}($1::uuid[]) d
          union all
          select jsonb_build_object('author', to_jsonb(t), 'of', r.id)::text from unnest($1::uuid[]) r(id) cross join lateral private.author_of_text${suffix}(r.id) t
          union all
          select jsonb_build_object('other', to_jsonb(o), 'of', r.id)::text from unnest($1::uuid[]) r(id) cross join lateral private.open_disagreement${suffix}(r.id) o`,
          [facts],
        )
      )
        .map(({ found }) => found)
        .toSorted();
    const states = async (tx: TransactionSql) =>
      Object.fromEntries(
        (
          await tx.unsafe<
            {
              id: string;
              author: string;
              answer: boolean;
              other: string | null;
              text: string | null;
              reason: string | null;
            }[]
          >(
            `select memory_id as id, said_by_participant_id as author, answer_message_id is not null as answer,
                other_memory_id as other, other_text as text, reason
               from private.describe_facts($1::uuid[])`,
            [facts],
          )
        ).map(({ id, author, answer, other, text, reason }) => [
          labels.get(id),
          [
            author === home.bob.id ? "bob" : "alice",
            answer,
            other === null ? null : labels.get(other),
            text,
            reason,
          ],
        ]),
      );
    await admin
      .begin("isolation level repeatable read", async (tx) => {
        await tx.unsafe(FACT_FUNCTIONS_BEFORE);
        for (const name of FACT_FUNCTIONS)
          await tx.unsafe(
            `grant execute on function private.${name}_before to nech_tenant`,
          );
        for (const [name, caller] of callers()) {
          await becomeCaller(tx, caller);
          await tx`set local role nech_tenant`;
          const now = await describeAs(tx, "");
          const before = await describeAs(tx, "_before");
          await tx`reset role`;
          expect({ name, now }).toEqual({ name, now: before });
        }
        await becomeCaller(tx, home.alice.caller);
        await tx`set local role nech_tenant`;
        expect(await states(tx)).toMatchObject({
          general: ["alice", false, DISPUTED, "Body", "both in one chat"],
          [DISPUTED]: ["alice", false, "general", "Body", "both in one chat"],
          [SAID]: ["alice", true, null, null, null],
          [OVER]: ["bob", false, null, null, null],
          [PUT_AWAY]: ["alice", false, SAID, "Body", "from an archived fact"],
          [ALL]: ["alice", false, "lobby", "Body", "in the lobby"],
          vault: [
            "alice",
            false,
            null,
            "Claim of: in the secret chat",
            "in the secret chat",
          ],
        });
        await tx`reset role`;
        await becomeCaller(tx, home.bob.caller);
        await tx`set local role nech_tenant`;
        expect(await states(tx)).toMatchObject({
          [ALL]: [
            "alice",
            false,
            null,
            "Claim of: in the lobby",
            "in the lobby",
          ],
          secret: ["alice", false, null, null, null],
        });
        throw new Undo();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Undo)) throw error;
      });
  }, 60_000);

  test("[control:facts-once] a page of facts finds the Conversations of the caller as often with 10 facts as with 50", async () => {
    const first = [...home.knowledge].find(
      ([, label]) => label === "general",
    )?.[0];
    if (first === undefined)
      throw new Error("expected the fact with a disagreement");
    const reads = {
      page: "select other_memory_id from private.describe_facts($1::uuid[])",
      cited: `select d.other_memory_id from public.memory_records r cross join lateral private.describe_facts(array[r.id]) d
        where r.answer_message_id = any($1::uuid[])`,
    };
    const count = async (read: keyof typeof reads, facts: number) => {
      let conversations = 0;
      await admin
        .begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          const ids = sortedIds(
            await tx.unsafe<{ id: string }[]>(PAGE_WITH_DISAGREEMENT, [
              first,
              facts,
            ]),
          );
          await tx`set local session_replication_role = origin`;
          await becomeCaller(tx, home.ai.caller);
          await tx`set local track_functions = 'all'`;
          const times = async () =>
            (await countQuestions(tx)).get("member_conversation_ids") ?? 0;
          const before = await times();
          await tx`set local role nech_tenant`;
          const rows = await tx.unsafe<{ other_memory_id: string | null }[]>(
            reads[read],
            [ids],
          );
          expect(rows).toHaveLength(facts);
          expect(
            rows.filter((row) => row.other_memory_id !== null),
          ).toHaveLength(1);
          await tx`reset role`;
          conversations = (await times()) - before;
          throw new Undo();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Undo)) throw error;
        });
      return conversations;
    };
    expect({
      page: [await count("page", 10), await count("page", 50)],
      cited: [await count("cited", 10), await count("cited", 50)],
    }).toEqual({ page: [5, 5], cited: [6, 6] });
  }, 60_000);

  test("[control:knowledge-read-end] an access that ends stops the read in the next statement of an open transaction", async () => {
    const ending = await build(admin);
    const without = (label: string) =>
      eachTable(EVERYTHING_OF_ALICE, (all) =>
        all.filter((each) => each !== label),
      );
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
        without("vault"),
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
        "the scope for Memory ends",
        ending.approver.caller,
        () =>
          admin`update private.credentials set scopes = array['knowledge:read'] where id = ${ending.approver.credential}`,
        reads([], QUESTIONS),
      ],
      [
        "the right of a guest to read questions ends",
        ending.trustedGuest.caller,
        () =>
          admin`update private.credentials set scopes = array['messages:read'] where id = ${ending.trustedGuest.caller.credential_id}`,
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
            `prepare read_${table} as select id from public.${table}`,
          );
        const execute = async (table: Table) =>
          sortedIds(
            await open.unsafe<{ id: string }[]>(`execute read_${table}`),
          );
        const readAll = async () => ({
          memory_records: await execute("memory_records"),
          knowledge_requests: await execute("knowledge_requests"),
          knowledge_responses: await execute("knowledge_responses"),
        });
        const count = (all: Reads<readonly string[]>) =>
          TABLES.reduce((sum, table) => sum + all[table].length, 0);
        expect({
          name,
          more: count(await readAll()) > count(rest),
        }).toEqual({ name, more: true });
        await end();
        expect({
          name,
          ...toLabels(await readAll(), ending.knowledge),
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

test("[control:knowledge-read-no-deadlock] the migrations change only the rule of the tenant role, and never wait for a page that reads the tables in any order", async () => {
  await withMigrationDatabase(async (db, name, files, apply) => {
    const rules = files.filter((file) =>
      /^20270131\d{6}_\w+_read_rule\.sql$/.test(file),
    );
    for (const file of files.filter((each) => each < (rules[0] ?? "")))
      await apply(file);
    const page = postgres(databaseUrl(ADMIN_URL, name), { max: 1 });
    const observer = postgres(ADMIN_URL, { max: 1 });
    const policiesOfOthers = async () => [
      ...(await db`
        select tablename, policyname, cmd, roles::text, permissive, qual, with_check from pg_policies
         where not (tablename = any(${[...TABLES]}) and 'nech_tenant' = any(roles))
         order by schemaname, tablename, policyname`),
    ];
    try {
      const before = await policiesOfOthers();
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
      expect(rules).toHaveLength(3);
      expect(outcomes).toEqual(
        ORDERS_OF_A_PAGE.map((order) => ({
          order: order.join(", "),
          failed: [],
        })),
      );
      expect(before.length).toBeGreaterThan(100);
      expect(await policiesOfOthers()).toEqual(before);
    } finally {
      await page.end();
      await observer.end();
    }
  });
}, 90_000);
