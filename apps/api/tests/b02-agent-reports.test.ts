import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  listAgentReportsContract,
  type NechProcessRuntime,
} from "@nech/runtime";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";

describe("GET /v1/reports", () => {
  const ws = randomUUID();
  const alice = randomUUID();
  const aliceUser = randomUUID();
  const ai = randomUUID();
  const general = randomUUID();
  const connection = randomUUID();
  const aiToken = `nech_pat_${randomUUID().replaceAll("-", "")}b02a`;
  let admin: postgres.Sql;
  let db: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 2 });
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 3 });
    runtime = createProcessRuntime(createRlsProcessLayer(db));
    app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
      publicApiOrigin: "https://api.nech.example",
      webOrigin: "https://app.nech.example",
    });
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b02-${ws.slice(0, 8)}`}, 'B02')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
      values (${alice}, ${ws}, 'human', 'owner', ${aliceUser}, 'Alice', 'alice')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
      values (${ai}, ${ws}, 'agent', 'member', 'Codex', 'codex', ${alice})`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${connection}, ${ws}, ${ai}, 'mcp', 'codex', 'active')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
      values (${randomUUID()}, ${ws}, ${ai}, ${connection}, 'machine', ${hashBearerToken(aiToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${general}, ${ws}, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${general}, ${ws}, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${ws}, ${general}, ${alice}, 'owner', 'authorised', 0), (${ws}, ${general}, ${ai}, 'member', 'authorised', 0)`;
    for (const [index, text] of [
      "[QUESTION] Which index?",
      "[PLAN] New index",
      "[DONE] Old index",
    ].entries()) {
      const id = randomUUID();
      await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
        values (${id}, ${ws}, ${general}, ${ai}, ${index + 1}, ${id}, ${"0".repeat(64)}, ${admin.json([{ type: "text", text }])})`;
    }
    await admin`insert into public.approvals
      (workspace_id, conversation_id, requester_participant_id, required_approver_participant_id, action, parameters, parameters_sha256,
       reason, consequences, status, expires_at, create_idempotency_key, create_payload_hash, created_at)
      values (${ws}, ${general}, ${ai}, ${alice}, 'deploy.production', '{}'::jsonb, ${"0".repeat(64)}, 'Reason', 'Consequences', 'pending',
        now() + interval '1 hour', 'b05', ${"0".repeat(64)}, now() - interval '5 minutes')`;
  }, 60_000);

  afterAll(async () => {
    await runtime.dispose();
    await db.close();
    await admin.end({ timeout: 5 });
  });

  async function get(query: string) {
    const response = await app.request(`/v1/reports${query}`, {
      headers: {
        authorization: `Bearer ${await signHumanTestJwt(aliceUser)}`,
        "x-nech-workspace-id": ws,
      },
    });
    const body: unknown = await response.json();
    return { status: response.status, body };
  }

  async function page(query: string) {
    const { status, body } = await get(query);
    expect(status).toBe(200);
    const decoded =
      await listAgentReportsContract.outputStandardSchema["~standard"].validate(
        body,
      );
    if (decoded.issues) throw new Error(JSON.stringify(decoded.issues));
    return decoded.value;
  }

  test("[control:b02-door-pages] a person pages through the reports, and each page has the full counts", async () => {
    const first = await page("?limit=2");
    expect(first.reports.map(({ title, group }) => [title, group])).toEqual([
      ["Which index?", "needs_you"],
      ["New index", "in_progress"],
    ]);
    expect(first.counts).toEqual({
      needs_you: 1,
      in_progress: 1,
      quiet: 0,
      finished: 1,
    });
    const last = await page(
      `?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
    );
    expect(last.reports.map(({ title }) => title)).toEqual(["Old index"]);
    expect(last.counts).toEqual(first.counts);
    expect(last.nextCursor).toBeNull();
    expect((await page("?stage=DONE")).reports).toHaveLength(1);
  });

  test("[control:b02-door-input] an unknown stage, a changed cursor and an unknown key each give 400", async () => {
    for (const query of [
      "?stage=SHIPPED",
      "?cursor=abc",
      "?group=quiet",
      "?includeWaiting=yes",
      "?includeSteps=yes",
    ])
      expect((await get(query)).status).toBe(400);
  });

  test("[control:b05-door-waiting] the items that wait for the person come only on request, and they are in the count and on one page", async () => {
    const plain = await page("");
    expect(plain).not.toHaveProperty("waiting");
    expect(plain.counts.needs_you).toBe(1);
    const joined: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const next = await page(
        `?includeWaiting=true&limit=1${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      expect(next.counts.needs_you).toBe(2);
      joined.push(
        ...next.reports.map(({ title }) => title),
        ...(next.waiting ?? []).map(({ title }) => title),
      );
      cursor = next.nextCursor;
    }
    expect(joined).toEqual([
      "Which index?",
      "deploy.production",
      "New index",
      "Old index",
    ]);
  });

  test("[control:b22-door-steps] the steps of a task come only on request, and an answer without them is as before", async () => {
    const plain = await page("");
    for (const report of plain.reports)
      expect(report).not.toHaveProperty("history");
    const full = await page("?includeSteps=true");
    const withoutSteps = full.reports.map(
      ({ history: _history, ...report }) => report,
    );
    expect(withoutSteps).toEqual([...plain.reports]);
    for (const { history, stage, newestAt } of full.reports) {
      expect(history?.isComplete).toBe(true);
      expect(history?.steps.at(-1)?.tag).toBe(stage);
      expect(history?.lastFromAiAt).toBe(newestAt);
      expect(history?.silences).toEqual([]);
    }
  });

  test("[control:b02-door-people-only] the token of an AI cannot read the Home of its person", async () => {
    const response = await app.request("/v1/reports", {
      headers: {
        authorization: `Bearer ${aiToken}`,
        "x-nech-workspace-id": ws,
      },
    });
    expect(response.status).toBe(403);
    const body: unknown = await response.json();
    expect(isRecord(body) && body.error).toMatchObject({ code: "FORBIDDEN" });
  });
});
