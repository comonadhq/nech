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

test.describe("B13/S1 M4 human web workflows: Requests, Artefacts, Handoffs, ZIP export, feed cards, and live redaction", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];

  const aliceEmail = `m4-alice-${randomUUID().slice(0, 8)}@nech.test`;
  const alicePassword = `AlicePass!${randomUUID().slice(0, 8)}`;
  const bobEmail = `m4-bob-${randomUUID().slice(0, 8)}@nech.test`;
  const bobPassword = `BobPass!${randomUUID().slice(0, 8)}`;
  const carolEmail = `m4-carol-${randomUUID().slice(0, 8)}@nech.test`;
  const carolPassword = `CarolPass!${randomUUID().slice(0, 8)}`;

  const wsId = randomUUID();
  const wsSlug = `m4-e2e-${wsId.slice(0, 8)}`;
  const convGeneralId = randomUUID();
  const convVaultId = randomUUID();
  const alicePartId = randomUUID();
  const bobPartId = randomUUID();
  const carolPartId = randomUUID();

  let bobToken = "";
  let vaultHandoffId = "";
  const vaultSecretPhrase = `VAULT-SECRET-${randomUUID().slice(0, 8)}`;

  test.beforeAll(async () => {
    const [aliceUserId, bobUserId, carolUserId] = await Promise.all([
      createSupabaseUser(aliceEmail, alicePassword),
      createSupabaseUser(bobEmail, bobPassword),
      createSupabaseUser(carolEmail, carolPassword),
    ]);
    createdUserIds.push(aliceUserId, bobUserId, carolUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${wsSlug}, 'M4 E2E Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${alicePartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Owner'),
      (${bobPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Member'),
      (${carolPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${carolUserId}::uuid, 'Carol Bystander')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${convVaultId}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'general', 'General', 'Main M4 channel'),
      (${convVaultId}::uuid, ${wsId}::uuid, 'vault', 'Vault', 'Private evidence source')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convGeneralId}::uuid, ${alicePartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${bobPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${carolPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convVaultId}::uuid, ${alicePartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convVaultId}::uuid, ${bobPartId}::uuid, 'member')`;

    const [aliceToken, signedBobToken] = await Promise.all([
      signInPasswordToken(aliceEmail, alicePassword),
      signInPasswordToken(bobEmail, bobPassword),
    ]);
    bobToken = signedBobToken;

    const vaultMsgRes = await fetch(`${API_ORIGIN}/v1/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${aliceToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convVaultId,
        idempotencyKey: `m4-vault-msg-${randomUUID()}`,
        blocks: [
          { type: "text", text: `Private finding: ${vaultSecretPhrase}` },
        ],
      }),
    });
    expect(vaultMsgRes.status).toBe(201);
    const vaultMsgJson: unknown = await vaultMsgRes.json();
    if (!isRecord(vaultMsgJson) || typeof vaultMsgJson.id !== "string") {
      throw new Error("expected vault message id");
    }

    const vaultHoRes = await fetch(`${API_ORIGIN}/v1/handoffs`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${aliceToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convGeneralId,
        recipientParticipantId: bobPartId,
        title: "Cross-channel Vault Audit",
        objective: "Verify private evidence redaction for non-members",
        summary: "Contains private vault finding",
        expectedResult: "Bob confirms audit",
        items: [
          {
            itemKind: "message",
            sourceConversationId: convVaultId,
            messageId: vaultMsgJson.id,
          },
        ],
        idempotencyKey: `m4-vault-ho-${randomUUID()}`,
      }),
    });
    expect(vaultHoRes.status).toBe(201);
    const vaultHoJson: unknown = await vaultHoRes.json();
    if (
      !isRecord(vaultHoJson) ||
      !isRecord(vaultHoJson.handoff) ||
      typeof vaultHoJson.handoff.id !== "string"
    ) {
      throw new Error("expected vault handoff id");
    }
    vaultHandoffId = vaultHoJson.handoff.id;
  });

  test.afterAll(async () => {
    await Promise.all(createdUserIds.map((id) => deleteSupabaseUser(id)));
    await admin.end({ timeout: 5 });
  });

  test("[control:b13-web-views] [control:b13-m4-acceptance] walks Requests, Artefacts upload/scan/download/attach, Handoffs preview/ZIP export, feed cards, access_lost redaction, and 0 axe-core violations", async ({
    page,
    browser,
  }) => {
    await page.goto(`${WEB_ORIGIN}/login`);
    await page.getByLabel("Email").fill(aliceEmail);
    await page.getByLabel("Password").fill(alicePassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}`), { timeout: 20_000 });

    await expect(page.getByRole("link", { name: "Requests" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Artefacts" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Handoffs" })).toBeVisible();

    await page.getByRole("link", { name: "Requests" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}/requests`), {
      timeout: 15_000,
    });
    await expect(page.getByTestId("m4-realtime-status")).toHaveText("Live", {
      timeout: 15_000,
    });
    await assertZeroAxeViolations(page, "M4 /requests view");

    await page.getByLabel("Title").fill("Verify M4 launch checklist");
    await page
      .getByRole("textbox", { name: "Request details" })
      .fill("Confirm clean artefact scans and deterministic ZIP exports.");
    await page.getByRole("button", { name: "Create request" }).click();

    await expect(page.getByTestId("request-detail-status")).toHaveText(
      "requested",
      { timeout: 15_000 },
    );
    const createdReqItem = page
      .getByTestId("request-list-item")
      .filter({ hasText: "Verify M4 launch checklist" })
      .first();
    const createdRequestId =
      await createdReqItem.getAttribute("data-request-id");
    expect(createdRequestId).toBeTruthy();

    const acceptRes = await fetch(`${API_ORIGIN}/v1/requests/accept`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bobToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestId: createdRequestId,
        idempotencyKey: `m4-bob-accept-${randomUUID()}`,
      }),
    });
    expect(acceptRes.status).toBe(200);

    const respondRes = await fetch(`${API_ORIGIN}/v1/requests/respond`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bobToken}`,
        "x-nech-workspace-id": wsId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requestId: createdRequestId,
        text: "Checklist verified cleanly.",
        idempotencyKey: `m4-bob-respond-${randomUUID()}`,
      }),
    });
    expect(respondRes.status).toBe(201);

    await expect(page.getByTestId("request-detail-status")).toHaveText(
      "submitted",
      { timeout: 15_000 },
    );
    await page.getByRole("button", { name: "Complete" }).click();
    await expect(page.getByTestId("request-detail-status")).toHaveText(
      "completed",
      { timeout: 15_000 },
    );

    await page.getByRole("link", { name: "Artefacts" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}/artefacts`), {
      timeout: 15_000,
    });
    await expect(page.getByTestId("m4-realtime-status")).toHaveText("Live", {
      timeout: 15_000,
    });
    await assertZeroAxeViolations(page, "M4 /artefacts view");

    const fileContents = "M4 Release Notes\nAll checks verified.\n";
    await page.locator("#artefact-file-input").setInputFiles({
      name: "release-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(fileContents, "utf8"),
    });
    await page.getByLabel("Title (optional)").fill("M4 Release Notes");
    await page.getByRole("button", { name: "Upload artefact" }).click();

    await expect(
      page.getByTestId("artefact-version-status").first(),
    ).toHaveText("clean", { timeout: 20_000 });
    await expect(page.getByTestId("artefact-inline-preview")).toContainText(
      "M4 Release Notes",
    );

    const downloadHref = await page
      .getByTestId("artefact-download-link")
      .first()
      .getAttribute("href");
    expect(downloadHref).toBeTruthy();
    const downloadResponse = await page.request.get(
      `${WEB_ORIGIN}${downloadHref}`,
    );
    expect(downloadResponse.status()).toBe(200);
    expect(downloadResponse.headers()["content-disposition"]).toContain(
      "attachment",
    );
    expect(downloadResponse.headers()["x-content-type-options"]).toBe(
      "nosniff",
    );
    expect(downloadResponse.headers()["cache-control"]).toContain("no-store");
    expect(downloadResponse.headers()["cache-control"]).toContain("private");
    expect(downloadResponse.headers()["content-security-policy"]).toBe(
      "sandbox",
    );
    expect(await downloadResponse.text()).toBe(fileContents);

    await page.getByRole("link", { name: "Back to workspace" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}/channels/general`), {
      timeout: 15_000,
    });

    await expect(page.getByTestId("request-card").first()).toBeVisible();
    const attachChip = page
      .getByTestId("attach-artefact-chip")
      .filter({ hasText: "release-notes.txt (v1)" })
      .first();
    await expect(attachChip).toBeVisible({ timeout: 15_000 });
    await attachChip.click();

    await page
      .locator("#channel-message-input")
      .fill("Sharing release notes with clean attachment");
    await page.getByRole("button", { name: "Send message" }).click();

    const attachedCard = page
      .getByTestId("message-item")
      .filter({ hasText: "Sharing release notes with clean attachment" })
      .first();
    await expect(attachedCard).toBeVisible({ timeout: 15_000 });
    await expect(attachedCard.getByTestId("artefact-card")).toContainText(
      "release-notes.txt (v1)",
    );
    const attachedMessageId =
      await attachedCard.getAttribute("data-message-id");
    expect(attachedMessageId).toBeTruthy();
    const attachedById = page.locator(
      `[data-testid="message-item"][data-message-id="${attachedMessageId}"]`,
    );

    await attachedById.getByRole("button", { name: "Edit" }).click();
    await attachedById
      .getByLabel("Edit message")
      .fill("Sharing release notes (edited text)");
    await attachedById.getByRole("button", { name: "Save changes" }).click();

    await expect(attachedById).toContainText(
      "Sharing release notes (edited text)",
      { timeout: 15_000 },
    );
    await expect(attachedById.getByTestId("artefact-card")).toContainText(
      "release-notes.txt (v1)",
    );

    await page.getByRole("link", { name: "Handoffs" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}/handoffs`), {
      timeout: 15_000,
    });
    await expect(page.getByTestId("m4-realtime-status")).toHaveText("Live", {
      timeout: 15_000,
    });
    await assertZeroAxeViolations(page, "M4 /handoffs view");

    await page.getByLabel("Title").fill("M4 Final Delivery Handoff");
    await page.getByLabel("Expected result").fill("Confirm ZIP bundle offline");
    await page
      .getByLabel("Objective")
      .fill("Hand off verified release notes to Bob");
    await page
      .getByLabel("Summary")
      .fill("All requests completed and release notes scanned clean.");
    await page.getByLabel(/release-notes\.txt \(v1\)/).click();
    await page.getByRole("button", { name: "Create handoff" }).click();

    await expect(page.getByTestId("handoff-detail-status")).toHaveText("open", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("evidence-artefact-item")).toContainText(
      "release-notes.txt (v1)",
    );

    await page.getByRole("tab", { name: "HANDOFF.md" }).click();
    await expect(page.getByTestId("handoff-markdown-preview")).toContainText(
      "M4 Final Delivery Handoff",
    );

    await page.getByTestId("export-handoff-zip-button").click();
    const zipDownloadLink = page
      .getByTestId("download-handoff-zip-link")
      .first();
    await expect(zipDownloadLink).toBeVisible({ timeout: 25_000 });

    const zipHref = await zipDownloadLink.getAttribute("href");
    expect(zipHref).toBeTruthy();
    const zipRes = await page.request.get(`${WEB_ORIGIN}${zipHref}`);
    expect(zipRes.status()).toBe(200);
    expect(zipRes.headers()["content-disposition"]).toContain("attachment");
    expect(zipRes.headers()["x-content-type-options"]).toBe("nosniff");
    const zipBytes = await zipRes.body();
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    await page.getByRole("link", { name: "Back to workspace" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}/channels/general`), {
      timeout: 15_000,
    });
    await expect(page.getByTestId("handoff-card").first()).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "M4 feed with request, artefact, and handoff cards",
    );

    const carolContext = await browser.newContext();
    try {
      const carolPage = await carolContext.newPage();
      await carolPage.goto(`${WEB_ORIGIN}/login`);
      await carolPage.getByLabel("Email").fill(carolEmail);
      await carolPage.getByLabel("Password").fill(carolPassword);
      await carolPage.getByRole("button", { name: "Sign in" }).click();
      await carolPage.waitForURL(new RegExp(`/w/${wsSlug}`), {
        timeout: 20_000,
      });

      await carolPage.goto(
        `${WEB_ORIGIN}/w/${wsSlug}/handoffs?handoffId=${encodeURIComponent(vaultHandoffId)}`,
      );
      await expect(
        carolPage.getByTestId("redacted-evidence-item"),
      ).toHaveAttribute("data-redaction-reason", "access_lost", {
        timeout: 15_000,
      });
      await expect(carolPage.locator("body")).not.toContainText(
        vaultSecretPhrase,
      );

      const bystanderZipRes = await carolPage.request.get(
        `${WEB_ORIGIN}${zipHref}`,
      );
      expect(bystanderZipRes.status()).toBe(404);
    } finally {
      await carolContext.close();
    }
  });
});
