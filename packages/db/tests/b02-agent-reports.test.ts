import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseParticipantId,
  parseWorkspaceId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listAgentReportFacts,
  MAX_CHECKED_ROOTS,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("agent report facts", () => {
  const admin = postgres(ADMIN_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  const person = () => must(parseParticipantId(randomUUID()));
  const ws = must(parseWorkspaceId(randomUUID()));
  const alice = person();
  const aliceUser = randomUUID();
  const bob = person();
  const bobUser = randomUUID();
  const aliceAi = person();
  const bobAi = person();
  const guest = person();
  const general = randomUUID();
  const vault = randomUUID();
  const secret = randomUUID();
  const contactId = randomUUID();
  const guestToken = `nech_pat_${randomUUID().replaceAll("-", "")}b02g`;
  const sequences = new Map<string, number>();
  let db: RlsDb;
  let asAlice: ParticipantPrincipal;
  let asBob: ParticipantPrincipal;
  let asGuest: ParticipantPrincipal;

  async function say(
    conversationId: string,
    sender: string,
    text: string,
    root: string | null = null,
    mentions: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    const sequence = (sequences.get(conversationId) ?? 0) + 1;
    sequences.set(conversationId, sequence);
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id)
      values (${id}, ${ws}, ${conversationId}, ${sender}, ${sequence}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text }])}, ${root})`;
    if (mentions !== null)
      await admin`insert into public.message_mentions (workspace_id, conversation_id, message_id, mentioned_participant_id)
        values (${ws}, ${conversationId}, ${id}, ${mentions})`;
    return id;
  }

  async function read(
    principal: ParticipantPrincipal,
    audience: "mine" | "all",
  ) {
    const { facts, hasOlderReports } = must(
      await listAgentReportFacts(db, principal, audience),
    );
    return {
      hasOlderReports,
      byTitle: new Map(facts.map((fact) => [fact.root.title, fact])),
    };
  }

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 3 });
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b02-${ws.slice(0, 8)}`}, 'B02')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${alice}, ${ws}, 'human', 'admin', ${aliceUser}, 'Alice', 'alice'),
      (${bob}, ${ws}, 'human', 'member', ${bobUser}, 'Bob', 'bob')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id) values
      (${aliceAi}, ${ws}, 'agent', 'member', 'Codex', 'codex', ${alice}),
      (${bobAi}, ${ws}, 'agent', 'member', 'Claude', 'claude', ${bob}),
      (${guest}, ${ws}, 'external_contact', 'contact', 'Partner Bot', 'partner', null)`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${randomUUID()}, ${ws}, ${aliceAi}, 'mcp', 'codex', 'active')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${general}, ${ws}, 'public_channel'), (${vault}, ${ws}, 'private_channel'), (${secret}, ${ws}, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${general}, ${ws}, 'general', 'General'), (${vault}, ${ws}, 'vault', 'Vault'), (${secret}, ${ws}, 'secret', 'Secret')`;
    for (const [conversationId, members] of [
      [general, [alice, bob, aliceAi, bobAi]],
      [vault, [alice, aliceAi]],
      [secret, [bob, bobAi]],
    ] as const)
      for (const member of members)
        await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
          values (${ws}, ${conversationId}, ${member}, 'member', 'authorised', 0)`;

    const plain = await say(
      general,
      aliceAi,
      "[START] Plain task\nPR: https://github.com/acme/shop/pull/7",
    );
    await say(general, aliceAi, "[REVIEW] Round one", plain);
    await say(general, bob, "Looks good", plain);
    await say(general, bob, "The words [DONE] in a sentence", plain);
    const bold = await say(general, aliceAi, "**[START]** Bold task");
    await say(general, aliceAi, "[MERGED] Main\nNext action: nothing", bold);
    await say(general, aliceAi, "Hello, no tag [START]");
    await say(general, bob, "[START] A person started this");
    await say(general, bobAi, "[START] Bob task");
    const asks = await say(general, bobAi, "[START] Bob asks Alice");
    await say(general, bobAi, "[PR] @alice please look", asks, alice);
    const answered = await say(general, bobAi, "[START] Alice answered");
    await say(general, bobAi, "[QUESTION] Which one?", answered, alice);
    await say(general, alice, "The first one", answered);
    await say(vault, aliceAi, "[START] Vault task");
    await say(secret, bobAi, "[START] Secret task");
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes, status, created_by_participant_id, hard_expires_at)
      values (${contactId}, ${ws}, ${guest}, 'partner@example.test', array['messages:read']::text[], 'active', ${alice}, '2099-01-01')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${randomUUID()}, ${ws}, ${guest}, ${contactId}, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${general}, ${guest}, 'guest', 'none', ${sequences.get(general) ?? 0})`;
    await say(general, guest, "[START] Guest task");

    const lookup = createPgCredentialLookupStore(db);
    const human = async (user: string) =>
      must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          lookup,
          await signHumanTestJwt(user),
          ws,
        ),
      );
    asAlice = await human(aliceUser);
    asBob = await human(bobUser);
    asGuest = must(await authenticateBearerToken(lookup, guestToken, ws));
  }, 60_000);

  afterAll(async () => {
    await db.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b02-report-access] an admin, a member and a guest each get only the Conversations that they are in", async () => {
    const [forAlice, forBob, forGuest] = await Promise.all([
      read(asAlice, "all"),
      read(asBob, "all"),
      read(asGuest, "all"),
    ]);
    const shared = [
      "Alice answered",
      "Bob asks Alice",
      "Bob task",
      "Bold task",
      "Guest task",
      "Plain task",
    ];
    expect([...forAlice.byTitle.keys()].toSorted()).toEqual([
      ...shared,
      "Vault task",
    ]);
    expect([...forBob.byTitle.keys()].toSorted()).toEqual([
      ...shared,
      "Secret task",
    ]);
    expect([...forGuest.byTitle.keys()]).toEqual(["Guest task"]);
    expect(JSON.stringify([...forGuest.byTitle])).not.toContain("Alice");
  });

  test("[control:b02-report-left] a person who left a Conversation loses its reports at once", async () => {
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where conversation_id = ${secret} and participant_id = ${bob}`;
    expect((await read(asBob, "all")).byTitle.has("Secret task")).toBe(false);
  });

  test("[control:b02-report-facts] the newest Message, the latest tag and the person come from stored rows", async () => {
    const { byTitle } = await read(asAlice, "all");
    const plain = byTitle.get("Plain task");
    expect(plain?.newest).toMatchObject({
      tag: null,
      senderParticipantId: bob,
      title: "The words [DONE] in a sentence",
    });
    expect(plain?.latestReport).toMatchObject({
      tag: "REVIEW",
      title: "Round one",
    });
    expect(plain?.root.pullRequest?.label).toBe("github.com/acme/shop#7");
    expect(plain?.ai).toEqual({
      participantId: aliceAi,
      displayName: "Codex",
      kind: "agent",
      primaryProvider: "codex",
      ownerParticipantId: alice,
      ownerDisplayName: "Alice",
    });
    expect(byTitle.get("Bold task")?.latestReport).toMatchObject({
      tag: "MERGED",
      nextAction: "nothing",
    });
    expect(byTitle.get("Bob asks Alice")?.newestMentionsViewer).toBe(true);
    expect(byTitle.get("Alice answered")?.newestMentionsViewer).toBe(false);
    expect(byTitle.get("Guest task")?.ai).toMatchObject({
      kind: "external_contact",
      ownerDisplayName: null,
    });
  });

  test("[control:b02-report-mine] the start view reads your own AI and each Thread of another AI that mentioned you", async () => {
    const { byTitle } = await read(asAlice, "mine");
    expect([...byTitle.keys()].toSorted()).toEqual([
      "Alice answered",
      "Bob asks Alice",
      "Bold task",
      "Plain task",
      "Vault task",
    ]);
  });

  test("[control:b02-report-budget] a busy Channel gets the free part of the budget, and the read says when older tasks exist", async () => {
    const busy = randomUUID();
    await admin`insert into public.conversations (id, workspace_id, kind) values (${busy}, ${ws}, 'private_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${busy}, ${bob}, 'member', 'authorised', 0), (${ws}, ${busy}, ${bobAi}, 'member', 'authorised', 0)`;
    const fill = (from: number, to: number) =>
      admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
        select gen_random_uuid(), ${ws}, ${busy}, ${bobAi}, g, 'busy-' || g, repeat('0', 64),
          jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Note ' || g))
        from generate_series(${from}::int, ${to}::int) g`;
    await fill(1, MAX_CHECKED_ROOTS - 100);
    const fits = await read(asBob, "mine");
    expect(fits.hasOlderReports).toBe(false);
    expect(fits.byTitle.has("Bob task")).toBe(true);
    await fill(MAX_CHECKED_ROOTS - 99, MAX_CHECKED_ROOTS + 1);
    const full = await read(asBob, "mine");
    expect(full.hasOlderReports).toBe(true);
    expect(full.byTitle.has("Bob task")).toBe(true);
  }, 30_000);

  test("[control:b02-report-reply-budget] many Threads with long talk and no later tag still give their first tag in time", async () => {
    const talk = randomUUID();
    await admin`insert into public.conversations (id, workspace_id, kind) values (${talk}, ${ws}, 'private_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${talk}, ${alice}, 'member', 'authorised', 0), (${ws}, ${talk}, ${aliceAi}, 'member', 'authorised', 0)`;
    await admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
      select gen_random_uuid(), ${ws}, ${talk}, ${aliceAi}, g, 'root-' || g, repeat('0', 64),
        jsonb_build_array(jsonb_build_object('type', 'text', 'text', '[PLAN] Talk ' || g))
      from generate_series(1, 300) g`;
      await tx`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id)
      select gen_random_uuid(), ${ws}, ${talk}, ${aliceAi}, 300 + row_number() over (), 'talk-' || row_number() over (), repeat('0', 64),
        jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'More talk')), root.id
      from public.messages root cross join generate_series(1, 60) reply
      where root.conversation_id = ${talk} and root.thread_root_message_id is null`;
    });
    const { byTitle } = await read(asAlice, "mine");
    expect(byTitle.get("Talk 7")?.latestReport.tag).toBe("PLAN");
    expect(
      [...byTitle.keys()].filter((t) => t.startsWith("Talk")),
    ).toHaveLength(300);
  }, 30_000);

  test("[control:b22-stage-stays] a named step of the AI keeps the last fixed stage of the task, also below talk and in a long Thread", async () => {
    const begin = async (title: string, ...replies: readonly string[]) => {
      const root = await say(vault, aliceAi, `[START] ${title}`);
      for (const text of replies) await say(vault, aliceAi, text, root);
      return root;
    };
    await begin("In review", "[REVIEW] Round one", "[STEP] Offers: two");
    const talked = await begin("Talked", "[PR] Ready", "[STEP] Waits");
    await say(vault, alice, "Good, go on", talked);
    await begin("Only steps", "[STEP] Offers: one", "[STEP] Booked");
    await begin("Began again", "[DONE] Ready", "[STEP] One more thing");
    await begin(
      "Many steps",
      "[CI] Green",
      ...Array.from({ length: 12 }, (_, round) => `[STEP] Draft: ${round}`),
    );
    await begin(
      "False words",
      "[BLOCKED] No key",
      "The word [CI] in a sentence",
      "[STEP] Waits: for a key",
    );
    await say(vault, aliceAi, "[STEP] Named from the start");
    const { byTitle } = await read(asAlice, "mine");
    const found = [
      "In review",
      "Talked",
      "Only steps",
      "Began again",
      "Many steps",
      "False words",
      "Named from the start",
      "Vault task",
    ].map((title) => {
      const fact = byTitle.get(title);
      return [title, fact?.latestReport.tag, fact?.latestStage];
    });
    expect(found).toEqual([
      ["In review", "STEP", "REVIEW"],
      ["Talked", "STEP", "PR"],
      ["Only steps", "STEP", "START"],
      ["Began again", "STEP", "DONE"],
      ["Many steps", "STEP", "CI"],
      ["False words", "STEP", "BLOCKED"],
      ["Named from the start", "STEP", null],
      ["Vault task", "START", "START"],
    ]);
  });

  test("[control:b22-stage-alone] the stage of a task does not depend on the number of other tasks that have a named step", async () => {
    const TASKS = 60;
    const STEPS = 60;
    await admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
        select gen_random_uuid(), ${ws}, ${vault}, ${aliceAi}, 1000000 + n * 1000, 'alone-' || n, repeat('0', 64),
          jsonb_build_array(jsonb_build_object('type', 'text', 'text', '[START] Alone ' || n)) from generate_series(1, ${TASKS}::int) n`;
      await tx`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id)
        select gen_random_uuid(), ${ws}, ${vault}, ${aliceAi}, root.sequence + step, root.idempotency_key || '-' || step, repeat('0', 64),
          jsonb_build_array(jsonb_build_object('type', 'text', 'text', case when step = 1 then '[PR] Open' else '[STEP] Draft: ' || step end)), root.id
        from public.messages root, generate_series(1, ${STEPS}::int) step
        where root.workspace_id = ${ws} and root.idempotency_key like 'alone-%' and root.thread_root_message_id is null`;
    });
    const { byTitle } = await read(asAlice, "mine");
    const stages = Array.from(
      { length: TASKS },
      (_, n) => byTitle.get(`Alone ${n + 1}`)?.latestStage,
    );
    expect(new Set(stages)).toEqual(new Set(["PR"]));
  });

  test("[control:b02-report-mention-places] a Mention in the first Message, or two in one Thread, gives one report, and a deleted first Message gives none", async () => {
    const first = await say(
      general,
      bobAi,
      "[PLAN] Mention first",
      null,
      alice,
    );
    await say(general, bobAi, "[PR] Again", first, alice);
    const gone = await say(general, bobAi, "[PLAN] Deleted task");
    await say(general, bobAi, "[PR] For Alice", gone, alice);
    await admin`update public.messages set deleted_at = now(), deleted_by_participant_id = ${bobAi}, blocks = '[]'::jsonb where id = ${gone}`;
    const { facts } = must(await listAgentReportFacts(db, asAlice, "mine"));
    const titles = facts.map((fact) => fact.root.title);
    expect(titles.filter((title) => title === "Mention first")).toHaveLength(1);
    expect(titles).not.toContain("Deleted task");
  });
});
