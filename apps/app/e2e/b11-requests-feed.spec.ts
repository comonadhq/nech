import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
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

test.describe("B11/S1 request feed badges, immutability controls, and 10-scope PAT UI", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];

  const ownerEmail = `b11-owner-${randomUUID().slice(0, 8)}@nech.test`;
  const ownerPassword = `OwnerPass!${randomUUID().slice(0, 8)}`;
  const assigneeEmail = `b11-assignee-${randomUUID().slice(0, 8)}@nech.test`;
  const assigneePassword = `AssigneePass!${randomUUID().slice(0, 8)}`;

  const wsId = randomUUID();
  const wsSlug = `b11-e2e-${wsId.slice(0, 8)}`;
  const convGeneralId = randomUUID();
  const ownerPartId = randomUUID();
  const assigneePartId = randomUUID();

  let normalMessageId = "";
  let requestOriginMessageId = "";
  let acceptEventMessageId = "";
  let responseMessageId = "";

  test.beforeAll(async () => {
    const [ownerUserId, assigneeUserId] = await Promise.all([
      createSupabaseUser(ownerEmail, ownerPassword),
      createSupabaseUser(assigneeEmail, assigneePassword),
    ]);
    createdUserIds.push(ownerUserId, assigneeUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${wsSlug}, 'B11 Requests E2E Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'B11 Owner'),
      (${assigneePartId}::uuid, ${wsId}::uuid, 'human', 'member', ${assigneeUserId}::uuid, 'B11 Assignee')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'general', 'General', 'B11 request badges')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convGeneralId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${assigneePartId}::uuid, 'member')`;

    const [ownerToken, assigneeToken] = await Promise.all([
      signInPasswordToken(ownerEmail, ownerPassword),
      signInPasswordToken(assigneeEmail, assigneePassword),
    ]);

    const normalRes = await fetch(`${API_ORIGIN}/v1/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ownerToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convGeneralId,
        idempotencyKey: `b11-e2e-normal-${randomUUID()}`,
        blocks: [{ type: "text", text: "Normal editable channel message" }],
      }),
    });
    expect(normalRes.status).toBe(201);
    const normalJson: unknown = await normalRes.json();
    if (!isRecord(normalJson) || typeof normalJson.id !== "string") {
      throw new Error("expected normal message id");
    }
    normalMessageId = normalJson.id;

    const createReqRes = await fetch(`${API_ORIGIN}/v1/requests`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ownerToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convGeneralId,
        assigneeParticipantId: assigneePartId,
        title: "Verify release checklist",
        body: "Run smoke checks on staging cluster",
        requiresReview: false,
        idempotencyKey: `b11-e2e-req-${randomUUID()}`,
      }),
    });
    expect(createReqRes.status).toBe(201);
    const createReqJson: unknown = await createReqRes.json();
    if (
      !isRecord(createReqJson) ||
      !isRecord(createReqJson.request) ||
      typeof createReqJson.request.id !== "string" ||
      typeof createReqJson.messageId !== "string"
    ) {
      throw new Error("expected created request response");
    }
    const requestId = createReqJson.request.id;
    requestOriginMessageId = createReqJson.messageId;

    const acceptRes = await fetch(`${API_ORIGIN}/v1/requests/accept`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${assigneeToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestId,
        idempotencyKey: `b11-e2e-acc-${randomUUID()}`,
      }),
    });
    expect(acceptRes.status).toBe(200);
    const acceptJson: unknown = await acceptRes.json();
    if (!isRecord(acceptJson) || typeof acceptJson.messageId !== "string") {
      throw new Error("expected accept messageId");
    }
    acceptEventMessageId = acceptJson.messageId;

    const respondRes = await fetch(`${API_ORIGIN}/v1/requests/respond`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${assigneeToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestId,
        text: "All staging smoke checks passed",
        idempotencyKey: `b11-e2e-resp-${randomUUID()}`,
      }),
    });
    expect(respondRes.status).toBe(201);
    const respondJson: unknown = await respondRes.json();
    if (!isRecord(respondJson) || typeof respondJson.messageId !== "string") {
      throw new Error("expected respond messageId");
    }
    responseMessageId = respondJson.messageId;
  });

  test.afterAll(async () => {
    await Promise.all(createdUserIds.map((id) => deleteSupabaseUser(id)));
    await admin.end({ timeout: 5 });
  });

  test("[control:b11-web-badge] renders inline request badges with status at send, hides edit/delete on request/event/response messages while keeping them on normal messages, lists all 10 PAT scopes, and passes axe-core", async ({
    page,
  }) => {
    await page.goto(`${WEB_ORIGIN}/login`);
    await page.getByLabel("Email").fill(ownerEmail);
    await page.getByLabel("Password").fill(ownerPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}`), { timeout: 20_000 });

    const normalCard = page.locator(
      `[data-testid="message-item"][data-message-id="${normalMessageId}"]`,
    );
    await expect(normalCard).toBeVisible();
    await expect(
      normalCard.getByRole("button", { name: "Edit" }),
    ).toBeVisible();
    await expect(
      normalCard.getByRole("button", { name: "Delete" }),
    ).toBeVisible();

    const requestCard = page.locator(
      `[data-testid="message-item"][data-message-id="${requestOriginMessageId}"]`,
    );
    await expect(requestCard).toBeVisible();
    await expect(requestCard.getByTestId("request-badge")).toHaveText(
      "Request · requested (at send)",
    );
    await expect(requestCard.getByRole("button", { name: "Edit" })).toHaveCount(
      0,
    );
    await expect(
      requestCard.getByRole("button", { name: "Delete" }),
    ).toHaveCount(0);

    await assertZeroAxeViolations(page, "B11 channel feed with request badge");

    await requestCard.getByRole("button", { name: "2 replies" }).click();
    const acceptReply = page.locator(
      `[data-testid="thread-message-item"][data-message-id="${acceptEventMessageId}"]`,
    );
    const responseReply = page.locator(
      `[data-testid="thread-message-item"][data-message-id="${responseMessageId}"]`,
    );
    await expect(acceptReply).toBeVisible();
    await expect(responseReply).toBeVisible();
    await expect(acceptReply.getByTestId("request-badge")).toHaveText(
      "Request · accepted (at send)",
    );
    await expect(responseReply.getByTestId("request-badge")).toHaveText(
      "Request · completed (at send)",
    );
    await expect(acceptReply.getByRole("button", { name: "Edit" })).toHaveCount(
      0,
    );
    await expect(
      acceptReply.getByRole("button", { name: "Delete" }),
    ).toHaveCount(0);
    await expect(
      responseReply.getByRole("button", { name: "Edit" }),
    ).toHaveCount(0);
    await expect(
      responseReply.getByRole("button", { name: "Delete" }),
    ).toHaveCount(0);

    await assertZeroAxeViolations(
      page,
      "B11 thread drawer with request replies",
    );

    await page.goto(`${WEB_ORIGIN}/w/${wsSlug}/connections`);
    await page.getByLabel("Display name").fill("B11 Scope Check Agent");
    await page.getByRole("button", { name: "Create connection" }).click();
    await expect(
      page.getByRole("heading", { name: "B11 Scope Check Agent" }),
    ).toBeVisible();

    for (const scope of [
      "messages:read",
      "messages:send",
      "channels:write",
      "conversations:write",
      "requests:read",
      "requests:write",
      "artefacts:read",
      "artefacts:write",
      "handoffs:read",
      "handoffs:write",
      "knowledge:read",
      "knowledge:write",
      "memory:read",
      "memory:write",
    ]) {
      await expect(
        page.getByText(scope, { exact: true }).first(),
      ).toBeVisible();
    }

    await assertZeroAxeViolations(page, "B11 connections 14-scope PAT panel");
  });
});
