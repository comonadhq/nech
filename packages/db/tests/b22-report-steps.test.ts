import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type MessageId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listReportReplies,
  listReportRepliesInTx,
  MAX_STEP_REPLIES,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
} from "@nech/db";
import { sql } from "drizzle-orm";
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

const START = Date.parse("2026-12-24T08:00:00.000Z");
const HOUR = 3_600_000;

describe("the replies of a task", () => {
  const admin = postgres(ADMIN_URL, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  const ws = must(parseWorkspaceId(randomUUID()));
  const [alice, bob] = [randomUUID(), randomUUID()];
  const ai = must(parseParticipantId(randomUUID()));
  const otherAi = randomUUID();
  const [aliceUser, bobUser] = [randomUUID(), randomUUID()];
  const vault = must(parseConversationId(randomUUID()));
  let sequence = 0;
  let db: RlsDb;
  let asAlice: ParticipantPrincipal;
  let asBob: ParticipantPrincipal;

  async function say(
    hours: number,
    sender: string,
    text: string,
    root: MessageId | null = null,
  ): Promise<MessageId> {
    const id = must(parseMessageId(randomUUID()));
    sequence += 1;
    const postedAt = new Date(START + hours * HOUR);
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, posted_at)
      values (${id}, ${ws}, ${vault}, ${sender}, ${sequence}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text }])}, ${root}, ${postedAt})`;
    return id;
  }

  async function read(
    principal: ParticipantPrincipal,
    ...rootIds: readonly MessageId[]
  ) {
    const replies = must(
      await listReportReplies(
        db,
        principal,
        rootIds.map((rootMessageId) => ({
          conversationId: vault,
          rootMessageId,
          aiParticipantId: ai,
        })),
      ),
    );
    const toHours = (time: Date) => (time.getTime() - START) / HOUR;
    return rootIds.map((id) => {
      const task = replies.get(id);
      return {
        messages: task?.messages.map(({ tag, stepName, author, postedAt }) => [
          toHours(postedAt),
          author,
          tag,
          stepName,
        ]),
        isComplete: task?.isComplete,
      };
    });
  }

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 2 });
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b22-${ws.slice(0, 8)}`}, 'B22')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${alice}, ${ws}, 'human', 'admin', ${aliceUser}, 'Alice', 'alice'),
      (${bob}, ${ws}, 'human', 'member', ${bobUser}, 'Bob', 'bob')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
      values (${ai}, ${ws}, 'agent', 'member', 'Codex', 'codex', ${alice}),
        (${otherAi}, ${ws}, 'agent', 'member', 'Claude', 'claude', ${bob})`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${vault}, ${ws}, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${vault}, ${ws}, 'vault', 'Vault')`;
    for (const member of [alice, ai, otherAi])
      await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
        values (${ws}, ${vault}, ${member}, 'member', 'authorised', 0)`;
    const sign = async (user: string) =>
      must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          createPgCredentialLookupStore(db),
          await signHumanTestJwt(user),
          ws,
        ),
      );
    asAlice = await sign(aliceUser);
    asBob = await sign(bobUser);
  });

  afterAll(async () => {
    await db.close();
    await admin.end();
  });

  test("[control:b22-history] each reply of a task comes with its time, its tag and who wrote it, oldest first, and a deleted one does not", async () => {
    const root = await say(0, ai, "[START] Offers for the trip");
    await say(1, ai, "[STEP] Offers: two came in", root);
    await say(2, alice, "Thanks", root);
    await say(3, ai, "**[STEP]** Booked\nNext action: pay", root);
    const gone = await say(4, ai, "[STEP] Gone", root);
    await admin`update public.messages set deleted_at = now(), deleted_by_participant_id = ${ai}, blocks = '[]'::jsonb where id = ${gone}`;
    await say(5, ai, "The word [DONE] in a sentence is no tag", root);
    await say(6, alice, "[QUESTION] Which hotel?", root);
    await say(6, otherAi, "[REVIEW] I looked at it", root);
    const quiet = await say(7, ai, "[PLAN] A task with no reply");
    expect(await read(asAlice, root, quiet)).toEqual([
      {
        messages: [
          [1, "ai", "STEP", "Offers"],
          [2, "person", null, null],
          [3, "ai", "STEP", "Booked"],
          [5, "ai", null, null],
          [6, "person", "QUESTION", null],
          [6, "other_ai", "REVIEW", null],
        ],
        isComplete: true,
      },
      { messages: [], isComplete: true },
    ]);
  });

  test("[control:b22-history-access] a person outside the chat gets nothing, also with the ID of the task", async () => {
    const root = await say(0, ai, "[START] A private task");
    await say(1, ai, "[DONE] Ready", root);
    expect(await read(asBob, root)).toEqual([
      { messages: [], isComplete: true },
    ]);
    expect((await read(asAlice, root))[0]?.messages).toHaveLength(1);
  });

  test("[control:b22-history-cut] a very long task gives its newest replies, and it says when nobody looked at the older ones", async () => {
    const root = await say(0, ai, "[START] A long task");
    await say(1, ai, "[PLAN] The first report", root);
    for (let round = 2; round <= MAX_STEP_REPLIES; round += 1)
      await say(round, alice, "Only talk", root);
    const [whole] = await read(asAlice, root);
    expect(whole?.messages).toHaveLength(MAX_STEP_REPLIES);
    expect(whole?.messages?.[0]).toEqual([1, "ai", "PLAN", null]);
    expect(whole?.isComplete).toBe(true);
    await say(MAX_STEP_REPLIES + 1, alice, "One more", root);
    const [cut] = await read(asAlice, root);
    expect(cut?.messages).toHaveLength(MAX_STEP_REPLIES);
    expect(cut?.messages?.[0]).toEqual([2, "person", null, null]);
    expect(cut?.isComplete).toBe(false);
  });

  test("[control:b22-asks-once] the read asks one time who the caller is, for one task and for many", async () => {
    const roots = await Promise.all(
      Array.from({ length: 12 }, (_, n) => say(n, ai, "[START] One of many")),
    );
    for (const root of roots) await say(20, ai, "[CI] Green", root);
    await admin`alter role nech_runtime set track_functions = 'all'`;
    const counting = createRlsDb({ connectionString: RUNTIME_URL, max: 1 });
    try {
      const countQuestions = async (tx: RlsTx) => {
        const [row] = await tx.execute(
          sql`select coalesce(sum(calls), 0)::int as calls from pg_stat_xact_user_functions where funcname = 'member_conversation_ids_without_window'`,
        );
        return Number(row?.calls);
      };
      const countFor = (rootIds: readonly MessageId[]) =>
        withRlsTransaction(counting, asAlice, async (tx) => {
          const before = await countQuestions(tx);
          must(
            await listReportRepliesInTx(
              tx,
              asAlice,
              rootIds.map((rootMessageId) => ({
                conversationId: vault,
                rootMessageId,
                aiParticipantId: ai,
              })),
            ),
          );
          return {
            ok: true as const,
            value: (await countQuestions(tx)) - before,
          };
        });
      expect(must(await countFor(roots.slice(0, 1)))).toBe(1);
      expect(must(await countFor(roots))).toBe(1);
    } finally {
      await counting.close();
      await admin`alter role nech_runtime reset track_functions`;
    }
  });
});
