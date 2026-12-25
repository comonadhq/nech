import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConversationId,
  parseMessageId,
  parseWorkspaceId,
  type MessageId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listReportHistories,
  MAX_STEP_REPLIES,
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

const START = Date.parse("2026-12-24T08:00:00.000Z");
const HOUR = 3_600_000;

describe("the history of a task", () => {
  const admin = postgres(ADMIN_URL, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  const ws = must(parseWorkspaceId(randomUUID()));
  const [alice, bob, ai] = [randomUUID(), randomUUID(), randomUUID()];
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
    const histories = must(
      await listReportHistories(
        db,
        principal,
        rootIds.map((rootMessageId) => ({
          conversationId: vault,
          rootMessageId,
        })),
      ),
    );
    return rootIds.map((id) => {
      const history = histories.get(id);
      return history === undefined
        ? null
        : {
            reports: history.reports.map(({ tag, stepName, postedAt }) => [
              tag,
              stepName,
              (postedAt.getTime() - START) / HOUR,
            ]),
            lastReport: (history.lastReportAt.getTime() - START) / HOUR,
            isCut: history.isCut,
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
      values (${ai}, ${ws}, 'agent', 'member', 'Codex', 'codex', ${alice})`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${vault}, ${ws}, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${vault}, ${ws}, 'vault', 'Vault')`;
    for (const member of [alice, ai])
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

  test("[control:b22-history] each tagged Message of a task is one report, oldest first, and a deleted one is none", async () => {
    const root = await say(0, ai, "[START] Offers for the trip");
    await say(1, ai, "[STEP] Offers: two came in", root);
    await say(2, alice, "Thanks", root);
    await say(3, ai, "**[STEP]** Booked\nNext action: pay", root);
    const gone = await say(4, ai, "[STEP] Gone", root);
    await admin`update public.messages set deleted_at = now(), deleted_by_participant_id = ${ai}, blocks = '[]'::jsonb where id = ${gone}`;
    await say(5, ai, "The word [DONE] in a sentence is no tag", root);
    await say(6, alice, "Good", root);
    const quiet = await say(7, ai, "[PLAN] A task with no reply");
    expect(await read(asAlice, root, quiet)).toEqual([
      {
        reports: [
          ["START", null, 0],
          ["STEP", "Offers", 1],
          ["STEP", "Booked", 3],
        ],
        lastReport: 5,
        isCut: false,
      },
      { reports: [["PLAN", null, 7]], lastReport: 7, isCut: false },
    ]);
  });

  test("[control:b22-history-access] a person outside the chat gets nothing, also with the ID of the task", async () => {
    const root = await say(0, ai, "[START] A private task");
    await say(1, ai, "[DONE] Ready", root);
    expect(await read(asBob, root)).toEqual([null]);
    expect((await read(asAlice, root))[0]?.reports).toHaveLength(2);
  });

  test("[control:b22-history-cut] a very long task gives its newest reports and says that older ones exist", async () => {
    const root = await say(0, ai, "[START] A long task");
    for (let round = 1; round <= MAX_STEP_REPLIES; round += 1)
      await say(round, ai, "[CI] Again", root);
    const [whole] = await read(asAlice, root);
    expect([whole?.reports.length, whole?.isCut]).toEqual([
      MAX_STEP_REPLIES + 1,
      false,
    ]);
    await say(MAX_STEP_REPLIES + 1, ai, "[DONE] Ready", root);
    const [cut] = await read(asAlice, root);
    expect([cut?.reports.length, cut?.isCut]).toEqual([
      MAX_STEP_REPLIES + 1,
      true,
    ]);
    expect(cut?.reports[0]).toEqual(["START", null, 0]);
    expect(cut?.reports.at(-1)).toEqual(["DONE", null, MAX_STEP_REPLIES + 1]);
  });
});
