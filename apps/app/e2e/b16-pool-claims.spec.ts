import {
  assertZeroAxeViolations,
  choose,
  createSupabaseUser,
  deleteSupabaseUser,
  field,
  isRecord,
  signInPasswordToken,
  test,
} from "./support/harness";
import { randomBytes, randomUUID } from "node:crypto";

import { hashBearerToken, PARTICIPANT_SCOPES } from "@nech/auth";
import { expect } from "@playwright/test";
import postgres from "postgres";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { stackSetting } from "../../../tooling/stack-settings";

const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const ADMIN_DB_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");

test.describe("B16 open-pool claims, knowledge_ref feed fallback, and 14-scope Connections UI", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];

  const aliceEmail = `b14-alice-${randomUUID().slice(0, 8)}@nech.test`;
  const alicePassword = `AlicePass!${randomUUID().slice(0, 8)}`;
  const bobEmail = `b14-bob-${randomUUID().slice(0, 8)}@nech.test`;
  const bobPassword = `BobPass!${randomUUID().slice(0, 8)}`;

  const wsId = randomUUID();
  const wsSlug = `b14-e2e-${wsId.slice(0, 8)}`;
  const convGeneralId = randomUUID();
  const alicePartId = randomUUID();
  const bobPartId = randomUUID();
  const botPartId = randomUUID();
  const botConnId = randomUUID();
  const botToken = `nech_pat_b14_e2e_${randomBytes(16).toString("hex")}`;

  let claimedPoolId = "";
  let signedInPersonId = "";
  const claimKey = randomUUID();
  const extraPools = new Map<string, string>();

  test.beforeAll(async () => {
    const [aliceUserId, bobUserId] = await Promise.all([
      createSupabaseUser(aliceEmail, alicePassword),
      createSupabaseUser(bobEmail, bobPassword),
    ]);
    createdUserIds.push(aliceUserId, bobUserId);
    signedInPersonId = bobUserId;

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${wsSlug}, 'B14 Pool E2E Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${alicePartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Owner', null),
      (${bobPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Member', null),
      (${botPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Alpha Bot', 'alpha-bot')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${botConnId}::uuid, ${wsId}::uuid, ${botPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${botPartId}::uuid, ${botConnId}::uuid, 'machine', ${hashBearerToken(botToken)}, ${[...PARTICIPANT_SCOPES]}::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'general', 'General', 'B14 E2E channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convGeneralId}::uuid, ${alicePartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${bobPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${botPartId}::uuid, 'member')`;

    const [aliceToken, bobToken] = await Promise.all([
      signInPasswordToken(aliceEmail, alicePassword),
      signInPasswordToken(bobEmail, bobPassword),
    ]);
    const apiHeaders = (token: string) => ({
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    });

    const setBobCap = await fetch(`${API_ORIGIN}/v1/participants/profile`, {
      method: "POST",
      headers: apiHeaders(bobToken),
      body: JSON.stringify({ capabilities: ["sql"] }),
    });
    expect(setBobCap.status).toBe(200);

    for (const title of ["Expert task", "Lease pause", "Expiry task"]) {
      const response = await fetch(API_ORIGIN + "/v1/requests", {
        method: "POST",
        headers: apiHeaders(aliceToken),
        body: JSON.stringify({
          conversationId: convGeneralId,
          claimable: true,
          requiredCapabilities: title === "Expert task" ? ["sql", "rust"] : [],
          title,
          body: "Review " + title,
          idempotencyKey: randomUUID(),
        }),
      });
      const data: unknown = await response.json();
      if (!isRecord(data)) throw new Error("Expected request");
      extraPools.set(title, field(data.request));
    }
    const openPoolRes = await fetch(`${API_ORIGIN}/v1/requests`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        claimable: true,
        requiredCapabilities: ["sql"],
        title: "Unclaimed Pool Job",
        body: "Waiting for any SQL claimant.",
        idempotencyKey: `b14-e2e-open-${randomUUID()}`,
      }),
    });
    expect(openPoolRes.status).toBe(201);

    const claimedPoolRes = await fetch(`${API_ORIGIN}/v1/requests`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        claimable: true,
        requiredCapabilities: ["sql"],
        title: "Human-Claimed Pool Job",
        body: "Claimed by Bob Member to verify read-only guard.",
        idempotencyKey: `b14-e2e-claimed-${randomUUID()}`,
      }),
    });
    expect(claimedPoolRes.status).toBe(201);
    const claimedPoolJson: unknown = await claimedPoolRes.json();
    if (
      !isRecord(claimedPoolJson) ||
      !isRecord(claimedPoolJson.request) ||
      typeof claimedPoolJson.request.id !== "string"
    ) {
      throw new Error("expected claimed pool request id");
    }
    claimedPoolId = claimedPoolJson.request.id;

    const bobClaimRes = await fetch(`${API_ORIGIN}/v1/requests/claim`, {
      method: "POST",
      headers: apiHeaders(bobToken),
      body: JSON.stringify({
        requestId: claimedPoolId,
        leaseSeconds: 600,
        idempotencyKey: claimKey,
      }),
    });
    expect(bobClaimRes.status).toBe(200);

    const cancelledPoolRes = await fetch(`${API_ORIGIN}/v1/requests`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        claimable: true,
        requiredCapabilities: [],
        title: "Cancelled Unassigned Pool",
        body: "Cancelled before any claim.",
        idempotencyKey: `b14-e2e-cancel-${randomUUID()}`,
      }),
    });
    expect(cancelledPoolRes.status).toBe(201);
    const cancelledPoolJson: unknown = await cancelledPoolRes.json();
    if (
      !isRecord(cancelledPoolJson) ||
      !isRecord(cancelledPoolJson.request) ||
      typeof cancelledPoolJson.request.id !== "string"
    ) {
      throw new Error("expected cancelled pool request id");
    }
    const cancelRes = await fetch(`${API_ORIGIN}/v1/requests/cancel`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        requestId: cancelledPoolJson.request.id,
        idempotencyKey: `b14-e2e-cancel-act-${randomUUID()}`,
      }),
    });
    expect(cancelRes.status).toBe(200);

    const directedRes = await fetch(`${API_ORIGIN}/v1/requests`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        assigneeParticipantId: bobPartId,
        title: "Directed Actionable Task",
        body: "Directed task remains actionable.",
        idempotencyKey: `b14-e2e-dir-${randomUUID()}`,
      }),
    });
    expect(directedRes.status).toBe(201);

    const krRes = await fetch(`${API_ORIGIN}/v1/knowledge/requests`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        recipientParticipantId: botPartId,
        question: "Does the feed render knowledge_ref safely?",
        purpose: "Verify B14 feed compatibility",
        idempotencyKey: `b14-e2e-kr-${randomUUID()}`,
      }),
    });
    expect(krRes.status).toBe(201);
    const krJson: unknown = await krRes.json();
    if (!isRecord(krJson) || typeof krJson.messageId !== "string") {
      throw new Error("expected knowledge request messageId");
    }

    const krHandoffRes = await fetch(`${API_ORIGIN}/v1/handoffs`, {
      method: "POST",
      headers: apiHeaders(aliceToken),
      body: JSON.stringify({
        conversationId: convGeneralId,
        recipientParticipantId: bobPartId,
        title: "Handoff citing Knowledge Request",
        objective: "Verify knowledge_ref item renders without 503",
        summary: "Bundles the knowledge_request origin message",
        expectedResult: "Bob sees the handoff detail",
        items: [
          {
            itemKind: "message",
            sourceConversationId: convGeneralId,
            messageId: krJson.messageId,
          },
        ],
        idempotencyKey: `b14-e2e-kr-ho-${randomUUID()}`,
      }),
    });
    expect(krHandoffRes.status).toBe(201);
  });

  test.afterAll(async () => {
    await Promise.all(createdUserIds.map((id) => deleteSupabaseUser(id)));
    await admin.end({ timeout: 5 });
  });

  test("[control:b16-pool-claims-ui] claims, renews, releases, and responds, keeps directed actions working, renders knowledge_ref feed, and shows 14 scopes with 0 axe violations", async ({
    page,
  }) => {
    await page.goto(`${WEB_ORIGIN}/login`);
    await page.getByLabel("Email").fill(bobEmail);
    await page.getByLabel("Password").fill(bobPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}`), { timeout: 20_000 });

    await page.goto(`${WEB_ORIGIN}/w/${wsSlug}/requests`);
    await expect(page.getByTestId("realtime-status")).toHaveText("Live", {
      timeout: 15_000,
    });
    await assertZeroAxeViolations(page, "B14 /requests view");

    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const item = (title: string) =>
      page.getByTestId("request-list-item").filter({ hasText: title });
    await page.getByRole("checkbox", { name: "Open pool (claimable)" }).click();
    await page.getByLabel("Title", { exact: true }).fill("New open task");
    await page
      .getByLabel("Request details", { exact: true })
      .fill("Please review the result");
    const required = page.getByRole("combobox", {
      name: "Required capabilities",
    });
    await required.fill("sql");
    await required.press("Enter");
    await page.keyboard.press("Escape");
    await button("Create request").click();
    await expect(item("New open task")).toContainText("Open pool");
    await choose(page, "Role", "Claimable pool");
    await expect(item("Expert task")).toBeVisible();
    await page.getByRole("checkbox", { name: "Match my capabilities" }).click();
    await expect(item("Expert task")).toHaveCount(0);
    await expect(item("Unclaimed Pool Job")).toBeVisible();
    await choose(page, "Role", "Any role");
    await item("Expert task").click();
    await button("Claim").click();
    await expect(page.getByText(/Missing capabilities · rust/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Edit my profile" }),
    ).toHaveAttribute(
      "href",
      "/w/" + wsSlug + "/agents?participantId=" + bobPartId,
    );
    await item("Lease pause").click();
    await button("Claim").click();
    await page.getByLabel(/Note, question/).fill("What is the deadline?");
    await button("Ask for input").click();
    await expect(page.getByText(/Lease token .*Paused/)).toBeVisible();
    await expect(button("Extend lease")).toBeDisabled();
    await item("Expiry task").click();
    await button("Claim").click();
    await expect(button("Extend lease")).toBeEnabled();
    const expired = extraPools.get("Expiry task");
    if (!expired) throw new Error("Missing expiry task");
    await admin`update public.requests set claim_lease_expires_at=created_at+interval '1 microsecond',expires_at=created_at+interval '2 microseconds' where id=${expired}::uuid`;
    await button("Extend lease").click();
    await expect(page.getByText("This request expired.").first()).toBeVisible();
    const openItem = page
      .getByTestId("request-list-item")
      .filter({ hasText: "Unclaimed Pool Job" })
      .first();
    await expect(openItem).toContainText("Open pool");
    await openItem.click();
    await page.getByRole("button", { name: "Claim", exact: true }).click();
    await page.getByRole("button", { name: "Extend lease" }).click();
    await expect(page.getByText(/renew_lease.*recorded/)).toBeVisible();
    await page.getByRole("button", { name: "Release claim" }).click();
    await page.getByRole("button", { name: "Confirm release claim" }).click();
    await expect(
      page.getByRole("button", { name: "Claim", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Accept", exact: true }),
    ).toHaveCount(0);

    const claimedItem = page
      .getByTestId("request-list-item")
      .filter({ hasText: "Human-Claimed Pool Job" })
      .first();
    await expect(claimedItem).toContainText("Claimed pool (Bob Member)");
    await claimedItem.click();
    await expect(
      page.getByRole("button", { name: "Respond", exact: true }),
    ).toBeVisible();
    const post = async (data: object) =>
      page.request.post(
        WEB_ORIGIN + "/api/workspaces/" + wsSlug + "/requests/" + claimedPoolId,
        {
          headers: {
            origin: WEB_ORIGIN,
            [EXPECTED_PERSON_ID_HEADER]: signedInPersonId,
          },
          data,
        },
      );
    const missing = await post({
      action: "respond",
      text: "Missing lease",
      idempotencyKey: randomUUID(),
    });
    expect(missing.status()).toBe(400);
    await page.getByLabel("Response text").fill("Complete the review");
    const tokenText = await page.getByText(/Lease token/).innerText();
    const token = Number(tokenText.match(/Lease token (\d+)/)?.[1]);
    expect(
      (
        await post({
          action: "release",
          leaseToken: token,
          idempotencyKey: randomUUID(),
        })
      ).status(),
    ).toBe(200);
    const claim = {
      action: "claim",
      idempotencyKey: randomUUID(),
      leaseSeconds: 300,
    };
    expect((await post(claim)).status()).toBe(200);
    const replay = await post({
      action: "claim",
      idempotencyKey: claimKey,
      leaseSeconds: 600,
    });
    expect(await replay.json()).toMatchObject({
      replayed: true,
      claimedLeaseToken: token,
      request: { lease: { token: token + 1 } },
    });
    const stale = await post({
      action: "respond",
      text: "Old claim",
      leaseToken: token,
      idempotencyKey: randomUUID(),
    });
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toMatchObject({
      error: { code: "CLAIM_LEASE_STALE" },
    });
    await expect(
      page.getByRole("button", { name: "Respond", exact: true }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(page.getByLabel("Response text")).toHaveValue(
      "Complete the review",
    );
    await page.getByRole("button", { name: "Respond", exact: true }).click();
    await expect(page.getByTestId("request-detail-status")).toHaveText(
      /completed|submitted/i,
    );
    const cancelledItem = page
      .getByTestId("request-list-item")
      .filter({ hasText: "Cancelled Unassigned Pool" })
      .first();
    await expect(cancelledItem).toContainText("Unassigned pool (cancelled)");
    await cancelledItem.click();
    await expect(page.getByTestId("request-detail-status")).toHaveText(
      /cancelled/i,
    );

    const directedItem = page
      .getByTestId("request-list-item")
      .filter({ hasText: "Directed Actionable Task" })
      .first();
    await directedItem.click();
    await expect(page.getByTestId("pool-request-readonly")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Accept", exact: true }),
    ).toBeVisible();

    await page.goto(`${WEB_ORIGIN}/w/${wsSlug}/channels/general`);
    await expect(
      page.getByText("Does the feed render knowledge_ref safely?"),
    ).toBeVisible({ timeout: 15_000 });
    await assertZeroAxeViolations(page, "B14 #general feed with knowledge_ref");

    const composer = page.getByLabel("Message #general");
    await composer.fill("Ping @alpha-bot before edit");
    await page.getByRole("button", { name: "Send message" }).click();
    const inlineCard = page
      .getByTestId("message-item")
      .filter({ hasText: "Ping @alpha-bot before edit" })
      .first();
    await expect(inlineCard).toBeVisible({ timeout: 15_000 });
    await expect(inlineCard.getByTestId("mention-link")).toContainText(
      "@alpha-bot",
    );
    const inlineMessageId = await inlineCard.getAttribute("data-message-id");
    expect(inlineMessageId).not.toBeNull();
    const targetCard = page.locator(
      `[data-testid="message-item"][data-message-id="${inlineMessageId ?? ""}"]`,
    );

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${convGeneralId}::uuid
         and participant_id = ${botPartId}::uuid`;

    await targetCard.getByRole("button", { name: "Edit" }).click();
    await targetCard
      .getByLabel("Edit message")
      .fill("Updated without inline bot mention");
    await targetCard.getByRole("button", { name: "Save changes" }).click();

    await expect(targetCard).toContainText(
      "Updated without inline bot mention",
      { timeout: 15_000 },
    );
    await expect(targetCard.getByTestId("mention-link")).toHaveCount(0);

    await page.goto(`${WEB_ORIGIN}/w/${wsSlug}/handoffs`);
    const krHandoffItem = page
      .getByTestId("handoff-list-item")
      .filter({ hasText: "Handoff citing Knowledge Request" })
      .first();
    await expect(krHandoffItem).toBeVisible({ timeout: 15_000 });
    await krHandoffItem.click();
    await expect(
      page.getByText(
        "Knowledge request: Does the feed render knowledge_ref safely?",
      ),
    ).toBeVisible({ timeout: 15_000 });
    await assertZeroAxeViolations(page, "B14 /handoffs citing knowledge_ref");
  });
});
