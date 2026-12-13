import { randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { hashBearerToken, PARTICIPANT_SCOPES } from "@nech/auth";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const SUPABASE_URL =
  process.env.NECH_E2E_SUPABASE_URL ?? "http://127.0.0.1:55321";
const SERVICE_ROLE_KEY = process.env.NECH_E2E_SUPABASE_SERVICE_ROLE_KEY ?? "";
const ADMIN_DB_URL =
  process.env.NECH_E2E_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function createSupabaseUser(
  email: string,
  password: string,
): Promise<string> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.id !== "string") {
    throw new Error(
      `failed to create user ${email}: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body.id;
}

async function signInPasswordToken(
  email: string,
  password: string,
): Promise<string> {
  const response = await fetch(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: SERVICE_ROLE_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    },
  );
  const body: unknown = await response.json();
  if (
    !response.ok ||
    !isRecord(body) ||
    typeof body.access_token !== "string"
  ) {
    throw new Error(
      `failed to sign in ${email}: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body.access_token;
}

async function deleteSupabaseUser(userId: string): Promise<void> {
  await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: "DELETE",
    headers: {
      apikey: SERVICE_ROLE_KEY,
      authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    },
  }).catch(() => undefined);
}

async function assertZeroAxeViolations(
  page: Page,
  label: string,
): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations,
    `axe-core violations on ${label}: ${JSON.stringify(results.violations, null, 2)}`,
  ).toEqual([]);
}

test.describe("B15/S1 Handoffs Overview memories list, disputed badge, access_lost redaction, and realtime refresh", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];

  const aliceEmail = `b15-alice-${randomUUID().slice(0, 8)}@nech.test`;
  const alicePassword = `AlicePass!${randomUUID().slice(0, 8)}`;
  const bobEmail = `b15-bob-${randomUUID().slice(0, 8)}@nech.test`;
  const bobPassword = `BobPass!${randomUUID().slice(0, 8)}`;

  const wsId = randomUUID();
  const wsSlug = `b15-e2e-${wsId.slice(0, 8)}`;
  const convGeneralId = randomUUID();
  const convVaultId = randomUUID();
  const alicePartId = randomUUID();
  const bobPartId = randomUUID();
  const botPartId = randomUUID();
  const botConnId = randomUUID();
  const botToken = `nech_pat_b15_e2e_${randomBytes(16).toString("hex")}`;

  let aliceAccessToken = "";
  let visibleMemoryId = "";
  let handoffId = "";

  test.beforeAll(async () => {
    const [aliceUserId, bobUserId] = await Promise.all([
      createSupabaseUser(aliceEmail, alicePassword),
      createSupabaseUser(bobEmail, bobPassword),
    ]);
    createdUserIds.push(aliceUserId, bobUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${wsSlug}, 'B15 Memories E2E Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${alicePartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Owner'),
      (${bobPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Member'),
      (${botPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Ops Bot')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${botConnId}::uuid, ${wsId}::uuid, ${botPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${botPartId}::uuid, ${botConnId}::uuid, 'machine', ${hashBearerToken(botToken)}, ${[...PARTICIPANT_SCOPES]}::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${convVaultId}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'general', 'General', 'Main team channel'),
      (${convVaultId}::uuid, ${wsId}::uuid, 'vault', 'Vault', 'Restricted vault')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convGeneralId}::uuid, ${alicePartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${bobPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${botPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convVaultId}::uuid, ${alicePartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convVaultId}::uuid, ${botPartId}::uuid, 'member')`;

    aliceAccessToken = await signInPasswordToken(aliceEmail, alicePassword);
    const apiHeaders = {
      authorization: `Bearer ${aliceAccessToken}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };

    const msgRes = await fetch(`${API_ORIGIN}/v1/messages`, {
      method: "POST",
      headers: apiHeaders,
      body: JSON.stringify({
        conversationId: convGeneralId,
        idempotencyKey: `b15-e2e-msg-${randomUUID()}`,
        blocks: [{ type: "text", text: "Handoff evidence message" }],
      }),
    });
    expect(msgRes.status).toBe(201);
    const msgBody: unknown = await msgRes.json();
    if (!isRecord(msgBody) || typeof msgBody.id !== "string") {
      throw new Error("missing message id");
    }

    const createMem = async (
      payload: Record<string, unknown>,
    ): Promise<string> => {
      const res = await fetch(`${API_ORIGIN}/v1/memories`, {
        method: "POST",
        headers: apiHeaders,
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(201);
      const body: unknown = await res.json();
      if (
        !isRecord(body) ||
        !isRecord(body.record) ||
        typeof body.record.id !== "string"
      ) {
        throw new Error(`unexpected memory response: ${JSON.stringify(body)}`);
      }
      return body.record.id;
    };

    visibleMemoryId = await createMem({
      scope: "conversation",
      conversationId: convGeneralId,
      kind: "decision",
      requestedStatus: "active",
      title: "Use PostgreSQL 17 for ledger",
      summary: "Confirmed during infra review",
      body: "All workspaces use PG17",
      tags: ["database"],
      knowledgeDomains: ["platform"],
      sources: [],
      idempotencyKey: `b15-e2e-m1-${randomUUID()}`,
    });

    const disputedMemoryId = await createMem({
      scope: "conversation",
      conversationId: convGeneralId,
      kind: "fact",
      requestedStatus: "active",
      title: "Staging backup window is 02:00 UTC",
      summary: null,
      body: null,
      tags: ["ops"],
      knowledgeDomains: ["infra"],
      sources: [],
      idempotencyKey: `b15-e2e-m2-${randomUUID()}`,
    });

    const vaultMemoryId = await createMem({
      scope: "conversation",
      conversationId: convVaultId,
      kind: "fact",
      requestedStatus: "active",
      title: "SECRET_VAULT_MEMORY_SHOULD_NOT_LEAK",
      summary: null,
      body: null,
      tags: [],
      knowledgeDomains: [],
      sources: [],
      idempotencyKey: `b15-e2e-m3-${randomUUID()}`,
    });

    const handoffRes = await fetch(`${API_ORIGIN}/v1/handoffs`, {
      method: "POST",
      headers: apiHeaders,
      body: JSON.stringify({
        conversationId: convGeneralId,
        recipientParticipantId: botPartId,
        title: "B15 Memories Handoff Package",
        objective: "Verify pinned memory display",
        summary: "Includes visible, disputed, and restricted pins",
        expectedResult: "Overview renders all three cleanly",
        items: [
          {
            itemKind: "message",
            sourceConversationId: convGeneralId,
            messageId: msgBody.id,
          },
        ],
        memories: [
          {
            memoryId: visibleMemoryId,
            expectedVersion: 1,
            note: "Binding rule",
          },
          {
            memoryId: disputedMemoryId,
            expectedVersion: 1,
          },
          {
            memoryId: vaultMemoryId,
            expectedVersion: 1,
          },
        ],
        idempotencyKey: `b15-e2e-ho-${randomUUID()}`,
      }),
    });
    expect(handoffRes.status).toBe(201);
    const hoBody: unknown = await handoffRes.json();
    if (
      !isRecord(hoBody) ||
      !isRecord(hoBody.handoff) ||
      typeof hoBody.handoff.id !== "string"
    ) {
      throw new Error("missing handoff id");
    }
    handoffId = hoBody.handoff.id;

    const disputeRes = await fetch(`${API_ORIGIN}/v1/memories/dispute`, {
      method: "POST",
      headers: apiHeaders,
      body: JSON.stringify({
        memoryId: disputedMemoryId,
        expectedVersion: 1,
        reason: "Window moved to 03:00 UTC",
        idempotencyKey: `b15-e2e-disp-${randomUUID()}`,
      }),
    });
    expect(disputeRes.status).toBe(200);
  });

  test.afterAll(async () => {
    for (const userId of createdUserIds) {
      await deleteSupabaseUser(userId);
    }
    await admin.end({ timeout: 5 });
  });

  test("[control:b15-handoff-memories-e2e] renders visible, disputed, and access_lost redacted memories with zero 503 alerts, refreshes on memory.updated, and passes axe-core", async ({
    page,
  }) => {
    await page.goto(`${WEB_ORIGIN}/login`);
    await page.getByLabel(/email/i).fill(bobEmail);
    await page.getByLabel(/password/i).fill(bobPassword);
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}`), { timeout: 15_000 });

    await page.goto(
      `${WEB_ORIGIN}/w/${wsSlug}/handoffs?handoffId=${encodeURIComponent(handoffId)}`,
    );

    await expect(
      page.getByRole("heading", { name: "Memories (3)" }),
    ).toBeVisible({ timeout: 15_000 });

    await expect(
      page.getByText("Received an invalid handoff detail payload."),
    ).toHaveCount(0);

    const visibleItems = page.getByTestId("pinned-memory-item");
    await expect(visibleItems).toHaveCount(2);
    await expect(visibleItems.nth(0)).toContainText("decision");
    await expect(visibleItems.nth(0)).toContainText(
      "Use PostgreSQL 17 for ledger",
    );
    await expect(visibleItems.nth(0)).toContainText("conversation");
    await expect(visibleItems.nth(0)).toContainText("v1");
    await expect(visibleItems.nth(0)).toContainText("Note: Binding rule");

    await expect(visibleItems.nth(1)).toContainText("fact");
    await expect(visibleItems.nth(1)).toContainText(
      "Staging backup window is 02:00 UTC",
    );
    await expect(visibleItems.nth(1)).toContainText("disputed");

    const redactedItem = page.locator(
      '[data-testid="redacted-memory-item"][data-redaction-reason="access_lost"]',
    );
    await expect(redactedItem).toHaveCount(1);
    await expect(redactedItem).toContainText("Redacted · access_lost");
    await expect(redactedItem).toContainText(
      "Memory #3 is hidden under live visibility rules.",
    );
    await expect(page.locator("body")).not.toContainText(
      "SECRET_VAULT_MEMORY_SHOULD_NOT_LEAK",
    );

    await assertZeroAxeViolations(page, "B15 handoff memories overview");

    const archiveRes = await fetch(`${API_ORIGIN}/v1/memories/archive`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${aliceAccessToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        memoryId: visibleMemoryId,
        expectedVersion: 1,
        note: "Archived during E2E realtime refresh check",
        idempotencyKey: `b15-e2e-arch-${randomUUID()}`,
      }),
    });
    expect(archiveRes.status).toBe(200);

    await expect(visibleItems.nth(0)).toContainText("archived since", {
      timeout: 10_000,
    });
  });
});
