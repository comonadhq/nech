import {
  assertZeroAxeViolations,
  closeContext,
  createSupabaseUser,
  deleteSupabaseUser,
  isRecord,
  leaveBeforeSessionEnds,
  signOut,
  test,
} from "./support/harness";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type ConsoleMessage, type Page } from "@playwright/test";
import postgres from "postgres";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { stackSetting } from "../../../tooling/stack-settings";
import { moreTab, morePage, tab } from "./support/phone";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const ADMIN_DB_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const SCREENSHOT_DIR = process.env.NECH_E2E_SCREENSHOT_DIR;

interface SeededFixture {
  readonly aliceEmail: string;
  readonly alicePassword: string;
  readonly aliceUserId: string;
  readonly bobEmail: string;
  readonly bobPassword: string;
  readonly bobUserId: string;
  readonly charlieEmail: string;
  readonly charliePassword: string;
  readonly charlieUserId: string;
  readonly daveEmail: string;
  readonly davePassword: string;
  readonly daveUserId: string;
  readonly wsAId: string;
  readonly wsASlug: string;
  readonly wsAName: string;
  readonly wsBId: string;
  readonly wsBSlug: string;
  readonly wsBName: string;
  readonly wsRevokedId: string;
  readonly wsRevokedSlug: string;
  readonly wsEmptyId: string;
  readonly wsEmptySlug: string;
  readonly convGeneralId: string;
  readonly convEngId: string;
  readonly convPrivateId: string;
  readonly convPrivateSlug: string;
  readonly convBId: string;
  readonly secretSentinelB: string;
}

async function assertZeroSevereAxeViolations(
  page: Page,
  label: string,
): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    severe,
    `axe-core violations on ${label}: ${JSON.stringify(severe, null, 2)}`,
  ).toEqual([]);
}

async function maybeCaptureScreenshot(
  page: Page,
  fileName: string,
): Promise<void> {
  if (SCREENSHOT_DIR === undefined || SCREENSHOT_DIR.trim() === "") return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: join(SCREENSHOT_DIR, fileName),
    fullPage: true,
  });
}

function collectPageErrors(
  pages: readonly Page[],
  isExpected: (consoleText: string) => boolean = () => false,
): { readonly pageErrors: string[]; readonly consoleErrors: string[] } {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  for (const page of pages) {
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !isExpected(msg.text())) {
        consoleErrors.push(msg.text());
      }
    });
  }
  return { pageErrors, consoleErrors };
}

async function signInAs(
  page: Page,
  email: string,
  password: string,
  loginUrl: string = "/login",
): Promise<void> {
  await page.goto(loginUrl);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("B05/S1 Next.js 16 web portal E2E, canonical routes, invites, DMs, instructions, and axe baseline", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  let fixture: SeededFixture;

  test.beforeAll(async () => {
    const suffix = randomUUID().slice(0, 8);
    const aliceEmail = `alice-${suffix}@nech.test`;
    const alicePassword = `AlicePass!${suffix}`;
    const bobEmail = `bob-${suffix}@nech.test`;
    const bobPassword = `BobPass!${suffix}`;
    const charlieEmail = `charlie-${suffix}@nech.test`;
    const charliePassword = `CharliePass!${suffix}`;
    const daveEmail = `dave-${suffix}@nech.test`;
    const davePassword = `DavePass!${suffix}`;

    const [aliceUserId, bobUserId, charlieUserId, daveUserId] =
      await Promise.all([
        createSupabaseUser(aliceEmail, alicePassword),
        createSupabaseUser(bobEmail, bobPassword),
        createSupabaseUser(charlieEmail, charliePassword),
        createSupabaseUser(daveEmail, davePassword),
      ]);
    createdUserIds.push(aliceUserId, bobUserId, charlieUserId, daveUserId);

    const wsAId = randomUUID();
    const wsBId = randomUUID();
    const wsRevokedId = randomUUID();
    const wsEmptyId = randomUUID();
    createdWorkspaceIds.push(wsAId, wsBId, wsRevokedId, wsEmptyId);
    const wsASlug = `acme-${suffix}`;
    const wsBSlug = `beta-${suffix}`;
    const wsRevokedSlug = `revoked-${suffix}`;
    const wsEmptySlug = `empty-${suffix}`;
    const wsAName = "Acme Alpha Workspace";
    const wsBName = "Beta Secret Vault";
    const secretSentinelB = `BETA_SECRET_SENTINEL_${suffix}`;

    const partAliceA = randomUUID();
    const partAgentA = randomUUID();
    const partBobA = randomUUID();
    const partAliceRevoked = randomUUID();
    const partAliceEmpty = randomUUID();
    const partBobB = randomUUID();
    const convGeneralId = randomUUID();
    const convEngId = randomUUID();
    const convPrivateId = randomUUID();
    const convPrivateSlug = "exec-private";
    const convBId = randomUUID();

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${wsASlug}, ${wsAName}),
      (${wsBId}::uuid, ${wsBSlug}, ${wsBName}),
      (${wsRevokedId}::uuid, ${wsRevokedSlug}, 'Revoked Workspace'),
      (${wsEmptyId}::uuid, ${wsEmptySlug}, 'Zero Channels Workspace')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, revoked_at) values
      (${partAliceA}::uuid, ${wsAId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Rivera', null),
      (${partAgentA}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Claude Engineer', null),
      (${partBobA}::uuid, ${wsAId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Colleague', null),
      (${partAliceRevoked}::uuid, ${wsRevokedId}::uuid, 'human', 'member', ${aliceUserId}::uuid, 'Alice Revoked', now()),
      (${partAliceEmpty}::uuid, ${wsEmptyId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Empty', null),
      (${partBobB}::uuid, ${wsBId}::uuid, 'human', 'owner', ${bobUserId}::uuid, 'Bob Vance', null)`;

    await admin`insert into public.conversations (id, workspace_id, kind, last_sequence) values
      (${convGeneralId}::uuid, ${wsAId}::uuid, 'public_channel', 2),
      (${convEngId}::uuid, ${wsAId}::uuid, 'public_channel', 1),
      (${convPrivateId}::uuid, ${wsAId}::uuid, 'private_channel', 0),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel', 1)`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Workspace-wide announcements and daily coordination'),
      (${convEngId}::uuid, ${wsAId}::uuid, 'engineering', 'Engineering', 'Architecture reviews, incidents, and release readiness'),
      (${convPrivateId}::uuid, ${wsAId}::uuid, ${convPrivateSlug}, 'Executive Private', 'Private channel hidden from Alice'),
      (${convBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Confidential workspace B channel')`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convGeneralId}::uuid, ${partAliceA}::uuid, 'owner'),
      (${wsAId}::uuid, ${convGeneralId}::uuid, ${partAgentA}::uuid, 'member'),
      (${wsAId}::uuid, ${convEngId}::uuid, ${partAliceA}::uuid, 'owner'),
      (${wsAId}::uuid, ${convEngId}::uuid, ${partAgentA}::uuid, 'member'),
      (${wsAId}::uuid, ${convPrivateId}::uuid, ${partBobA}::uuid, 'owner'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBobB}::uuid, 'owner')`;

    await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convGeneralId}::uuid, ${partAliceA}::uuid, 1, ${`seed-g1-${suffix}`}, 'h1', '[{"type":"text","text":"Welcome to Acme Alpha. All channels run under PostgreSQL RLS."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convGeneralId}::uuid, ${partAgentA}::uuid, 2, ${`seed-g2-${suffix}`}, 'h2', '[{"type":"text","text":"Connected over MCP and ready to review the M2 release checklist."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convEngId}::uuid, ${partAgentA}::uuid, 1, ${`seed-e1-${suffix}`}, 'h3', '[{"type":"text","text":"Playwright baseline and ui-sdk-test AST gate are queued for verification."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsBId}::uuid, ${convBId}::uuid, ${partBobB}::uuid, 1, ${`seed-b1-${suffix}`}, 'h4', ${JSON.stringify([{ type: "text", text: secretSentinelB }])}::text::jsonb)`;

    fixture = {
      aliceEmail,
      alicePassword,
      aliceUserId,
      bobEmail,
      bobPassword,
      bobUserId,
      charlieEmail,
      charliePassword,
      charlieUserId,
      daveEmail,
      davePassword,
      daveUserId,
      wsAId,
      wsASlug,
      wsAName,
      wsBId,
      wsBSlug,
      wsBName,
      wsRevokedId,
      wsRevokedSlug,
      wsEmptyId,
      wsEmptySlug,
      convGeneralId,
      convEngId,
      convPrivateId,
      convPrivateSlug,
      convBId,
      secretSentinelB,
    };
  });

  test.afterAll(async () => {
    for (const userId of createdUserIds) {
      await deleteSupabaseUser(userId);
    }
    if (createdWorkspaceIds.length > 0) {
      await admin`delete from public.audit_events where workspace_id = any(${createdWorkspaceIds}::uuid[])`.catch(
        () => undefined,
      );
      await admin`delete from public.workspaces where id = any(${createdWorkspaceIds}::uuid[])`.catch(
        () => undefined,
      );
    }
    await admin.end({ timeout: 5 });
  });

  test("[control:web-auth-proxy-redirect] [control:web-auth-payload] unauthenticated page, RSC, prefetch, and API calls deny with no-store, 0 leaks, and canonical safe return URLs", async () => {
    const protectedPaths = [
      "/onboarding",
      "/invite/continue",
      `/w/${fixture.wsASlug}`,
      `/w/${fixture.wsASlug}?channel=engineering`,
      `/w/${fixture.wsASlug}/channels/engineering`,
      `/w/${fixture.wsASlug}/dm/${fixture.convGeneralId}`,
    ];

    for (const path of protectedPaths) {
      const plainRes = await fetch(`${WEB_ORIGIN}${path}`, {
        redirect: "manual",
      });
      expect(plainRes.status).toBe(307);
      const plainResolved = new URL(
        plainRes.headers.get("location") ?? "",
        WEB_ORIGIN,
      );
      expect(plainResolved.origin).toBe(WEB_ORIGIN);
      expect(plainResolved.pathname).toBe("/login");
      expect(plainRes.headers.get("cache-control") ?? "").toContain("no-store");

      const directRes = await fetch(`${WEB_ORIGIN}${path}`, {
        redirect: "manual",
        headers: {
          "x-forwarded-host": "evil.example",
          "x-forwarded-proto": "https",
        },
      });
      expect(directRes.status).toBe(307);
      const location = directRes.headers.get("location") ?? "";
      expect(location.startsWith(`${WEB_ORIGIN}/login`)).toBe(true);
      expect(location).not.toContain("evil.example");
      expect(directRes.headers.get("cache-control") ?? "").toContain(
        "no-store",
      );
      const text = await directRes.text();
      expect(text).not.toContain(fixture.wsAName);
      expect(text).not.toContain(fixture.secretSentinelB);

      const rscRes = await fetch(`${WEB_ORIGIN}${path}`, {
        redirect: "manual",
        headers: {
          rsc: "1",
          "next-router-prefetch": "1",
        },
      });
      expect(rscRes.status).toBe(307);
      expect(rscRes.headers.get("cache-control") ?? "").toContain("no-store");
      const rscText = await rscRes.text();
      expect(rscText).not.toContain(fixture.wsAName);
      expect(rscText).not.toContain("Welcome to Acme Alpha");
    }

    const unauthCreateWs = await fetch(`${WEB_ORIGIN}/api/workspaces`, {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: WEB_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({ slug: "unauth-ws", name: "Should Fail" }),
    });
    expect(unauthCreateWs.status).toBe(401);
    expect(unauthCreateWs.headers.get("cache-control") ?? "").toContain(
      "no-store",
    );

    const unauthRedeem = await fetch(`${WEB_ORIGIN}/api/invites/redeem`, {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: WEB_ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({ token: "unauth-token" }),
    });
    expect(unauthRedeem.status).toBe(401);

    const apiUnauth = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/shell`,
      { redirect: "manual" },
    );
    expect(apiUnauth.status).toBe(401);
    expect(apiUnauth.headers.get("cache-control") ?? "").toContain("no-store");
    const apiBody = await apiUnauth.text();
    expect(apiBody).not.toContain(fixture.wsAName);
    expect(apiBody).not.toContain("Welcome to Acme Alpha");

    const unauthMsgText = `Unauth post ${randomUUID().slice(0, 8)}`;
    const unauthPost = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
      {
        method: "POST",
        headers: {
          origin: WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: fixture.convGeneralId,
          idempotencyKey: `unauth-${randomUUID()}`,
          blocks: [{ type: "text", text: unauthMsgText }],
        }),
      },
    );
    expect(unauthPost.status).toBe(401);
    const [unauthRows] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where blocks::text like ${`%${unauthMsgText}%`}`;
    expect(unauthRows?.count).toBe("0");
  });

  test("[control:web-send-roundtrip] [control:web-a11y-e2e] [control:web-canonical-routes] canonical routes, legacy bookmarks, malformed ?channel= fallback, zero-channel empty shell, send roundtrip, and axe baseline", async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto(`/w/${fixture.wsASlug}`);
    await expect(page).toHaveURL(
      new RegExp(`/login\\?next=%2Fw%2F${fixture.wsASlug}`),
    );
    await assertZeroSevereAxeViolations(page, "/login");
    await maybeCaptureScreenshot(page, "01-login-desktop.png");

    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}`)}`,
    );
    await expect(page).toHaveURL(`${WEB_ORIGIN}/w/${fixture.wsASlug}`);
    await expect(
      page.getByRole("heading", { name: "Home", exact: true }),
    ).toBeVisible();
    await page.goto(`/w/${fixture.wsASlug}/channels/general`);
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();
    await expect(page.getByText("Welcome to Acme Alpha")).toBeVisible();
    await assertZeroSevereAxeViolations(page, "/w/[slug]/channels/general");
    await maybeCaptureScreenshot(page, "02-workspace-general-desktop.png");

    const htmlSnapshot = await page.content();
    expect(htmlSnapshot).not.toContain("eyJhbGciOiJ");
    expect(htmlSnapshot).not.toContain(fixture.secretSentinelB);
    const documentCookie = await page.evaluate(() => document.cookie);
    expect(documentCookie).not.toContain("sb-");
    expect(documentCookie).not.toContain("eyJhbGciOiJ");

    await page.getByRole("link", { name: /engineering/i }).click();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/engineering`,
    );
    await expect(
      page.getByRole("heading", { name: "#engineering" }),
    ).toBeVisible();
    await expect(
      page.getByText("Playwright baseline and ui-sdk-test AST gate"),
    ).toBeVisible();

    const uniqueMessage = `Live browser round trip ${randomUUID().slice(0, 8)}`;
    await page.getByLabel("Message #engineering").fill(uniqueMessage);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(
      page.getByTestId("message-body").filter({ hasText: uniqueMessage }),
    ).toBeVisible();

    const authWorkspaceRes = await page.goto(
      `/w/${fixture.wsASlug}/channels/engineering`,
    );
    expect(authWorkspaceRes?.headers()["cache-control"] ?? "").toContain(
      "no-store",
    );
    await expect(page.getByText(uniqueMessage)).toBeVisible();
    await maybeCaptureScreenshot(page, "03-workspace-engineering-desktop.png");

    const [dbCount] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${fixture.wsAId}::uuid
        and conversation_id = ${fixture.convEngId}::uuid
        and blocks::text like ${`%${uniqueMessage}%`}`;
    expect(dbCount?.count).toBe("1");

    const guestPartId = randomUUID();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name)
      values (${guestPartId}::uuid, ${fixture.wsAId}::uuid, 'external_contact', 'contact', 'Vendor Guest')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${fixture.wsAId}::uuid, ${fixture.convEngId}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0)`;
    await page.reload();
    await page.getByRole("tab", { name: /Members/ }).click();
    const guestRow = page.locator("li", { hasText: "Vendor Guest" });
    await expect(guestRow).toBeVisible();
    await expect(
      guestRow.getByRole("button", { name: "Make owner" }),
    ).toHaveCount(0);
    await expect(guestRow.getByRole("button", { name: "Remove" })).toBeVisible({
      timeout: 2000,
    });
    const removeRefreshRsc = page.waitForResponse(
      (res) =>
        res.url().includes(`/w/${fixture.wsASlug}/channels/engineering`) &&
        res.request().headers().rsc === "1",
    );
    await guestRow.getByRole("button", { name: "Remove" }).click();
    await expect(guestRow).toHaveCount(0);
    await removeRefreshRsc;

    await page.goto("about:blank");
    await page.goto(`/w/${fixture.wsASlug}?channel=engineering`);
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/engineering`,
    );

    await page.goto(`/w/${fixture.wsASlug}?channel=stale-bookmark-404`);
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
    );
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();

    const malformedPageRes = await page.goto(
      `/w/${fixture.wsASlug}?channel=NOT_A_SLUG`,
    );
    expect(malformedPageRes?.status()).toBe(200);
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
    );
    await expect(page.getByLabel("Message #general")).toBeEnabled();

    const cookies = await context.cookies(WEB_ORIGIN);
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const malformedShellApi = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/shell?channel=NOT_A_SLUG`,
      { headers: { cookie: cookieHeader } },
    );
    expect(malformedShellApi.status).toBe(200);
    const malformedShellBody: unknown = await malformedShellApi.json();
    expect(malformedShellBody).toMatchObject({
      activeChannel: { slug: "general" },
    });

    const emptyWsRes = await page.goto(
      `/w/${fixture.wsEmptySlug}?channel=general`,
    );
    expect(emptyWsRes?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { name: "No accessible channels" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Chats" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Send message" }),
    ).toBeDisabled();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/w/${fixture.wsASlug}/channels/general`);
    await maybeCaptureScreenshot(page, "04-workspace-mobile.png");
    await page.setViewportSize({ width: 1280, height: 800 });

    const onboardingRes = await page.goto("/onboarding");
    expect(onboardingRes?.headers()["cache-control"] ?? "").toContain(
      "no-store",
    );
    await expect(
      page.getByRole("heading", { name: "Your Workspaces" }),
    ).toBeVisible();
    await expect(page.getByText(fixture.wsAName)).toBeVisible();
    await assertZeroSevereAxeViolations(page, "/onboarding");
    await maybeCaptureScreenshot(page, "05-onboarding-desktop.png");

    await page.goto(`/w/${fixture.wsASlug}/channels/engineering`);
    await expect(page.getByText(uniqueMessage)).toBeVisible();

    await signOut(page);
    await expect(page).toHaveURL(`${WEB_ORIGIN}/login`);

    await page.goBack();
    await expect(page).toHaveURL(/\/login/);
    const afterBackHtml = await page.content();
    expect(afterBackHtml).not.toContain(uniqueMessage);
    expect(afterBackHtml).not.toContain(fixture.wsAName);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("[control:web-send-retry] failed message retry preserves original conversationId and idempotencyKey across canonical route transitions", async ({
    page,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
    );
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
    );
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");

    const capturedBodies: {
      readonly conversationId?: string;
      readonly idempotencyKey?: string;
    }[] = [];
    let failFirst = true;

    await page.route(
      `**/api/workspaces/${fixture.wsASlug}/messages`,
      async (route) => {
        const raw = route.request().postData() ?? "{}";
        const parsed: unknown = JSON.parse(raw);
        if (isRecord(parsed)) {
          capturedBodies.push({
            ...(typeof parsed.conversationId === "string"
              ? { conversationId: parsed.conversationId }
              : {}),
            ...(typeof parsed.idempotencyKey === "string"
              ? { idempotencyKey: parsed.idempotencyKey }
              : {}),
          });
        }
        if (failFirst) {
          failFirst = false;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "simulated transient outage",
              },
            }),
          });
          return;
        }
        await route.continue();
      },
    );

    const retryText = `Retry-safe message ${randomUUID().slice(0, 8)}`;
    await page.getByLabel("Message #general").fill(retryText);
    await page.getByRole("button", { name: "Send message" }).click();
    const unsent = page.getByTestId("unsent-message");
    await expect(unsent).toHaveAttribute("data-status", "failed");
    await expect(unsent).toContainText(retryText);
    await expect(page.getByLabel("Message #general")).toBeEnabled();
    await expect(page.getByLabel("Message #general")).toHaveValue("");

    await page.getByRole("link", { name: /engineering/i }).click();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/engineering`,
    );
    await expect(
      page.getByRole("heading", { name: "#engineering" }),
    ).toBeVisible();
    await expect(page.getByLabel("Message #engineering")).toBeEnabled();
    await expect(page.getByLabel("Message #engineering")).toHaveValue("");
    await expect(unsent).toHaveCount(0);

    await page.getByRole("link", { name: /general/i }).click();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
    );
    await unsent.getByRole("button", { name: "Retry" }).click();
    await expect(unsent).toHaveCount(0);
    await expect(
      page.getByTestId("message-item").filter({ hasText: retryText }),
    ).toHaveCount(1);

    expect(capturedBodies.length).toBe(2);
    expect(capturedBodies[0]?.conversationId).toBe(fixture.convGeneralId);
    expect(capturedBodies[1]?.conversationId).toBe(fixture.convGeneralId);
    expect(capturedBodies[1]?.idempotencyKey).toBe(
      capturedBodies[0]?.idempotencyKey,
    );

    const [genCount] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${fixture.wsAId}::uuid
        and conversation_id = ${fixture.convGeneralId}::uuid
        and blocks::text like ${`%${retryText}%`}`;
    const [engCount] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${fixture.wsAId}::uuid
        and conversation_id = ${fixture.convEngId}::uuid
        and blocks::text like ${`%${retryText}%`}`;
    expect(genCount?.count).toBe("1");
    expect(engCount?.count).toBe("0");

    await page.unroute(`**/api/workspaces/${fixture.wsASlug}/messages`);
    let dropAfterCommit = true;
    let replayResponseBody: unknown;
    await page.route(
      `**/api/workspaces/${fixture.wsASlug}/messages`,
      async (route) => {
        if (dropAfterCommit) {
          dropAfterCommit = false;
          const upstream = await route.fetch();
          expect(upstream.status()).toBe(201);
          await route.fulfill({
            status: 502,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "simulated post-commit transport drop",
              },
            }),
          });
          return;
        }
        const upstream = await route.fetch();
        replayResponseBody = await upstream.json();
        await route.fulfill({ response: upstream });
      },
    );

    const postCommitText = `Post-commit replay ${randomUUID().slice(0, 8)}`;
    await page.getByLabel("Message #general").fill(postCommitText);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(unsent).toContainText(postCommitText);
    await expect(unsent).toHaveAttribute("data-status", "failed");
    await unsent.getByRole("button", { name: "Retry" }).click();
    await expect(unsent).toHaveCount(0);
    expect(replayResponseBody).toMatchObject({ replayed: true });
    await expect(page.getByText(postCommitText)).toBeVisible();

    const [replayRows] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${fixture.wsAId}::uuid
        and conversation_id = ${fixture.convGeneralId}::uuid
        and blocks::text like ${`%${postCommitText}%`}`;
    expect(replayRows?.count).toBe("1");
  });

  test("[control:web-tenant-isolation] [control:web-slug-privacy] [control:web-mutation-origin] [control:web-route-privacy] enforces same-origin POST/PATCH/DELETE writes and returns equivalent 404 privacy across foreign, revoked, hidden, wrong-kind, and missing canonical routes", async ({
    page,
    context,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      "/login?next=%2F%2Fevil.example%2Fpwn",
    );
    await expect(page).toHaveURL(`${WEB_ORIGIN}/w/${fixture.wsASlug}`);

    const cookies = await context.cookies(WEB_ORIGIN);
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

    const csrfChecks: readonly {
      readonly method: "POST" | "PATCH" | "DELETE";
      readonly url: string;
      readonly body?: string;
    }[] = [
      {
        method: "POST",
        url: `${WEB_ORIGIN}/api/workspaces`,
        body: JSON.stringify({
          slug: `csrf-ws-${randomUUID().slice(0, 8)}`,
          name: "CSRF Workspace",
        }),
      },
      {
        method: "POST",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        body: JSON.stringify({
          conversationId: fixture.convGeneralId,
          idempotencyKey: `csrf-${randomUUID()}`,
          blocks: [{ type: "text", text: "CSRF attempt must not commit" }],
        }),
      },
      {
        method: "POST",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels`,
        body: JSON.stringify({
          slug: `csrf-ch-${randomUUID().slice(0, 8)}`,
          name: "CSRF Channel",
        }),
      },
      {
        method: "PATCH",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels`,
        body: JSON.stringify({
          conversationId: fixture.convEngId,
          purpose: "CSRF mutated purpose",
        }),
      },
      {
        method: "DELETE",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels?conversationId=${fixture.convEngId}`,
      },
      {
        method: "POST",
        url: `${WEB_ORIGIN}/api/invites/redeem`,
        body: JSON.stringify({ token: "csrf-token" }),
      },
    ];

    for (const check of csrfChecks) {
      for (const badOrigin of ["https://evil.example", undefined]) {
        const res = await fetch(check.url, {
          method: check.method,
          headers: {
            cookie: cookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            ...(badOrigin !== undefined ? { origin: badOrigin } : {}),
            ...(check.body !== undefined
              ? { "content-type": "application/json" }
              : {}),
          },
          ...(check.body !== undefined ? { body: check.body } : {}),
        });
        expect(res.status).toBe(403);
      }
    }

    const forgedHeaderRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsBSlug}/messages`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
          origin: WEB_ORIGIN,
          authorization: "Bearer forged-header-token",
          "x-nech-workspace-id": fixture.wsBId,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: fixture.convBId,
          idempotencyKey: `forged-${randomUUID()}`,
          blocks: [{ type: "text", text: "Cross-tenant attempt" }],
        }),
      },
    );
    expect(forgedHeaderRes.status).toBe(404);

    const badChannelKindRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
          origin: WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          slug: `bad-kind-${randomUUID().slice(0, 8)}`,
          name: "Bad Kind",
          kind: "invalid_kind",
        }),
      },
    );
    expect(badChannelKindRes.status).toBe(400);

    const badInviteRoleRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/invites`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
          origin: WEB_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          role: "owner",
        }),
      },
    );
    expect(badInviteRoleRes.status).toBe(400);

    const [csrfRows] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where blocks::text like '%must not commit%'
         or blocks::text like '%Cross-tenant attempt%'`;
    expect(csrfRows?.count).toBe("0");

    const privatePaths: readonly string[] = [
      `/w/${fixture.wsBSlug}`,
      `/w/${fixture.wsRevokedSlug}`,
      "/w/never-created-slug-999",
      `/w/${fixture.wsASlug}/channels/${fixture.convPrivateSlug}`,
      `/w/${fixture.wsASlug}/channels/no-such-channel`,
      `/w/${fixture.wsASlug}/channels/NOT_A_SLUG`,
      `/w/${fixture.wsASlug}/dm/${fixture.convGeneralId}`,
      `/w/${fixture.wsASlug}/dm/${fixture.convBId}`,
      `/w/${fixture.wsASlug}/dm/${randomUUID()}`,
      `/w/${fixture.wsASlug}/dm/not-a-uuid`,
    ];

    const observedBodies: string[] = [];
    for (const targetPath of privatePaths) {
      const res = await page.goto(targetPath);
      expect(res?.status(), `status on ${targetPath}`).toBe(404);
      const bodyText = await page.locator("main").innerText();
      expect(bodyText).not.toContain(fixture.wsBName);
      expect(bodyText).not.toContain(fixture.secretSentinelB);
      expect(bodyText).not.toContain("Executive Private");
      observedBodies.push(bodyText);
    }
    const baselineNotFound = observedBodies[0];
    for (const body of observedBodies) {
      expect(body).toBe(baselineNotFound);
    }
  });

  test("[control:web-b05-e2e-journey] [control:web-invite-return] two-human Workspace creation, GET-safe HttpOnly invite resume, Channel CRUD and public join, versioned Instructions, DM roundtrip, and archive", async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const memberContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();

    try {
      await signInAs(ownerPage, fixture.charlieEmail, fixture.charliePassword);
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/onboarding`);
      await expect(
        ownerPage.getByRole("heading", { name: "No active workspaces yet" }),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(ownerPage, "/onboarding empty");
      await maybeCaptureScreenshot(
        ownerPage,
        "06-onboarding-empty-desktop.png",
      );

      const newWsSlug = `b05-live-${randomUUID().slice(0, 8)}`;
      const newWsName = "B05 Live Collaboration";
      await ownerPage.getByLabel("Workspace name").fill(newWsName);
      await ownerPage.getByLabel("Workspace URL slug").fill(newWsSlug);
      await ownerPage
        .getByLabel("Your display name (optional)")
        .fill("Charlie Founder");
      await ownerPage.getByRole("button", { name: "Create workspace" }).click();

      await expect(ownerPage).toHaveURL(
        `${WEB_ORIGIN}/w/${newWsSlug}/channels/general`,
      );
      await expect(
        ownerPage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(ownerPage, "new workspace #general");

      const [createdWsRow] = await admin<{ id: string }[]>`
        select id::text as id from public.workspaces where slug = ${newWsSlug} limit 1`;
      if (createdWsRow !== undefined) {
        createdWorkspaceIds.push(createdWsRow.id);
      }

      await ownerPage.getByTestId("workspace-menu-trigger").click();
      await ownerPage.getByTestId("workspace-menu-invite").click();
      await ownerPage
        .getByRole("button", { name: "Create invite link" })
        .click();
      const inviteInput = ownerPage.getByLabel("Generated invite link");
      await expect(inviteInput).toBeVisible();
      const inviteUrl = await inviteInput.inputValue();
      expect(inviteUrl).toContain(`${WEB_ORIGIN}/invite/`);
      const invitePath = new URL(inviteUrl).pathname;
      const rawToken = invitePath.slice("/invite/".length);
      expect(rawToken.length).toBeGreaterThanOrEqual(32);

      await ownerPage.getByRole("button", { name: "Close" }).click();

      const headProbe = await fetch(inviteUrl, { method: "HEAD" });
      expect(headProbe.status).toBe(200);
      expect(headProbe.headers.get("cache-control") ?? "").toContain(
        "no-store",
      );
      expect(headProbe.headers.get("referrer-policy")).toBe("no-referrer");

      const anonGetProbe = await fetch(inviteUrl, { method: "GET" });
      expect(anonGetProbe.status).toBe(200);
      expect(anonGetProbe.headers.get("cache-control") ?? "").toContain(
        "no-store",
      );
      expect(anonGetProbe.headers.get("referrer-policy")).toBe("no-referrer");
      const anonGetText = await anonGetProbe.text();
      expect(anonGetText).not.toContain(newWsName);
      expect(anonGetText).not.toContain(newWsSlug);

      await memberPage.goto(invitePath);
      await expect(
        memberPage.getByRole("heading", {
          name: "Sign in to review your invite",
        }),
      ).toBeVisible();
      expect(await memberPage.content()).not.toContain(newWsName);
      await assertZeroSevereAxeViolations(
        memberPage,
        "/invite/[token] signed out",
      );
      await maybeCaptureScreenshot(memberPage, "07-invite-signed-out.png");

      await memberPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await expect(memberPage).toHaveURL(
        `${WEB_ORIGIN}/login?next=%2Finvite%2Fcontinue`,
      );
      expect(memberPage.url()).not.toContain(rawToken);

      await memberPage.getByLabel("Email").fill(fixture.daveEmail);
      await memberPage.getByLabel("Password").fill(fixture.davePassword);
      await memberPage.getByRole("button", { name: "Sign in" }).click();

      await expect(memberPage).toHaveURL(`${WEB_ORIGIN}/invite/continue`);
      expect(memberPage.url()).not.toContain(rawToken);
      const memberDocCookie = await memberPage.evaluate(() => document.cookie);
      expect(memberDocCookie).not.toContain(rawToken);
      expect(memberDocCookie).not.toContain("nech_pending_invite");
      await expect(
        memberPage.getByRole("heading", { name: `Join ${newWsName}` }),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(memberPage, "/invite/continue");
      await maybeCaptureScreenshot(memberPage, "08-invite-accept.png");

      await memberPage
        .getByLabel("Display name (optional)")
        .fill("Dave Teammate");
      await memberPage.getByRole("button", { name: "Join workspace" }).click();
      await expect(memberPage).toHaveURL(`${WEB_ORIGIN}/w/${newWsSlug}`);
      await memberPage.goto(`/w/${newWsSlug}/channels/general`);
      await expect(
        memberPage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();

      await ownerPage.getByRole("button", { name: "Create channel" }).click();
      await ownerPage.getByLabel("Channel name").fill("Ops Readiness");
      await ownerPage.getByLabel("Channel slug").fill("ops-readiness");
      await ownerPage
        .getByLabel("Purpose (optional)")
        .fill("Release operations and handoffs");
      await ownerPage
        .getByLabel("Initial instructions (optional)")
        .fill("Initial v1 ops instructions");
      await ownerPage
        .getByRole("button", { name: "Create channel" })
        .last()
        .click();

      await expect(ownerPage).toHaveURL(
        `${WEB_ORIGIN}/w/${newWsSlug}/channels/ops-readiness`,
      );
      await expect(
        ownerPage.getByRole("heading", { name: "#ops-readiness", exact: true }),
      ).toBeVisible();

      await ownerPage.getByRole("tab", { name: /Instructions/i }).click();
      await expect(
        ownerPage.getByText("Initial v1 ops instructions").first(),
      ).toBeVisible();
      await ownerPage
        .getByLabel("Instruction body")
        .fill("Updated v2 ops instructions with escalation policy");
      await ownerPage.getByRole("button", { name: "Publish v2" }).click();
      await expect(
        ownerPage.getByTestId("instruction-version-2"),
      ).toBeVisible();
      await expect(
        ownerPage.getByTestId("instruction-version-1"),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(
        ownerPage,
        "channel instructions tab",
      );
      await maybeCaptureScreenshot(ownerPage, "09-channel-instructions.png");

      await memberPage.reload();
      const browseItem = memberPage
        .locator("li")
        .filter({ hasText: "ops-readiness" });
      await expect(browseItem).toBeVisible();
      await browseItem.getByRole("button", { name: "Join" }).click();
      await expect(memberPage).toHaveURL(
        `${WEB_ORIGIN}/w/${newWsSlug}/channels/ops-readiness`,
      );
      await memberPage.getByRole("tab", { name: /Instructions/i }).click();
      await expect(
        memberPage
          .getByText("Updated v2 ops instructions with escalation policy")
          .first(),
      ).toBeVisible();

      await memberPage.getByRole("tab", { name: "Threads" }).click();
      const opsMsg = `Joined ops channel ${randomUUID().slice(0, 8)}`;
      await memberPage.getByLabel("Message #ops-readiness").fill(opsMsg);
      await memberPage.getByRole("button", { name: "Send message" }).click();
      await expect(
        memberPage.getByTestId("message-body").filter({ hasText: opsMsg }),
      ).toBeVisible();

      await ownerPage.reload();
      await ownerPage
        .getByRole("button", { name: "New direct message" })
        .click();
      await ownerPage
        .getByRole("dialog")
        .getByRole("button", { name: /Dave Teammate/i })
        .click();
      await ownerPage.getByRole("button", { name: "Start DM" }).click();
      await expect(ownerPage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${newWsSlug}/dm/[0-9a-f-]{36}`),
      );
      const dmUrl = ownerPage.url();
      const dmMsg = `Private 1-to-1 DM ${randomUUID().slice(0, 8)}`;
      await ownerPage.getByLabel(/Message Dave Teammate/i).fill(dmMsg);
      await ownerPage.getByRole("button", { name: "Send message" }).click();
      await expect(
        ownerPage.getByTestId("message-body").filter({ hasText: dmMsg }),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(ownerPage, "canonical DM route");
      await maybeCaptureScreenshot(ownerPage, "10-direct-message.png");

      await memberPage.goto(new URL(dmUrl).pathname);
      await expect(memberPage.getByText(dmMsg)).toBeVisible();

      await ownerPage.goto(`/w/${newWsSlug}/channels/ops-readiness`);
      await ownerPage
        .locator("main")
        .getByRole("button", { name: "More", exact: true })
        .click();
      await ownerPage
        .getByRole("menuitem", { name: "Channel settings" })
        .click();
      await ownerPage.getByRole("button", { name: "Archive channel" }).click();
      await expect(
        ownerPage.getByText("This channel is archived"),
      ).toBeVisible();
      await expect(
        ownerPage.getByLabel("Message #ops-readiness"),
      ).toBeDisabled();
    } finally {
      await closeContext(ownerContext);
      await closeContext(memberContext);
    }
  });

  test("[control:web-session-lifecycle] denies revoked browser sessions immediately, blocks cross-origin logout, and routes new signups to onboarding", async ({
    page,
    context,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
    );
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();

    const cookies = await context.cookies(WEB_ORIGIN);
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

    const authCookies = cookies
      .filter((c) => c.name.includes("-auth-token"))
      .sort((a, b) => a.name.localeCompare(b.name));
    const firstAuthCookie = authCookies[0];
    expect(firstAuthCookie).toBeDefined();
    for (const cookie of authCookies) {
      expect(cookie.httpOnly).toBe(true);
      expect(cookie.sameSite).toBe("Lax");
    }
    const browserDocCookie = await page.evaluate(() => document.cookie);
    expect(browserDocCookie).not.toContain("auth-token");
    if (firstAuthCookie !== undefined) {
      const combinedCookieVal = authCookies.map((c) => c.value).join("");
      const rawSessionJson = combinedCookieVal.startsWith("base64-")
        ? Buffer.from(
            combinedCookieVal.slice("base64-".length),
            "base64url",
          ).toString("utf8")
        : combinedCookieVal;
      const parsedSession: unknown = JSON.parse(rawSessionJson);
      expect(isRecord(parsedSession)).toBe(true);
      if (isRecord(parsedSession)) {
        const expiredSession = {
          ...parsedSession,
          access_token: "eyJhbGciOiJFUzI1NiJ9.eyJleHAiOjF9.invalid",
          expires_at: 1,
          expires_in: 0,
        };
        const baseCookieName = firstAuthCookie.name.replace(/\.\d+$/, "");
        const tamperedValue = `base64-${Buffer.from(JSON.stringify(expiredSession), "utf8").toString("base64url")}`;
        const refreshedRes = await fetch(
          `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
          {
            redirect: "manual",
            headers: {
              cookie: `${baseCookieName}=${tamperedValue}`,
            },
          },
        );
        expect(refreshedRes.status).toBe(200);
        expect(refreshedRes.headers.get("cache-control") ?? "").toContain(
          "no-store",
        );
        const setCookies = refreshedRes.headers.getSetCookie();
        const refreshedAuthCookies = setCookies.filter((item) =>
          item.includes(baseCookieName),
        );
        expect(refreshedAuthCookies.length).toBeGreaterThan(0);
        for (const header of refreshedAuthCookies) {
          expect(header.toLowerCase()).toContain("httponly");
          expect(header.toLowerCase()).toContain("samesite=lax");
        }
        const refreshedHtml = await refreshedRes.text();
        expect(refreshedHtml).toContain("Welcome to Acme Alpha");
        expect(refreshedHtml).not.toContain("eyJhbGciOiJ");
      }
    }

    const foreignLogout = await fetch(`${WEB_ORIGIN}/api/auth/logout`, {
      method: "POST",
      headers: {
        cookie: cookieHeader,
        origin: "https://evil.example",
      },
    });
    expect(foreignLogout.status).toBe(403);

    await leaveBeforeSessionEnds(page);
    await admin`delete from auth.sessions where user_id = ${fixture.aliceUserId}::uuid`;

    const revokedPageRes = await fetch(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
      {
        redirect: "manual",
        headers: { cookie: cookieHeader },
      },
    );
    expect(revokedPageRes.status).toBe(307);
    expect(revokedPageRes.headers.get("cache-control") ?? "").toContain(
      "no-store",
    );
    const revokedLocation = new URL(
      revokedPageRes.headers.get("location") ?? "",
      WEB_ORIGIN,
    );
    expect(revokedLocation.pathname).toBe("/login");
    expect(await revokedPageRes.text()).not.toContain(fixture.wsAName);

    const revokedApiRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/shell`,
      {
        redirect: "manual",
        headers: { cookie: cookieHeader },
      },
    );
    expect(revokedApiRes.status).toBe(401);
    expect(revokedApiRes.headers.get("cache-control") ?? "").toContain(
      "no-store",
    );

    const signupSuffix = randomUUID().slice(0, 8);
    const signupEmail = `signup-${signupSuffix}@nech.test`;
    const signupPassword = `SignupPass!${signupSuffix}`;
    await page.goto("/login");
    await page.getByRole("tab", { name: "Create account" }).click();
    await page.getByLabel("Email").fill(signupEmail);
    await page.getByLabel("Password").fill(signupPassword);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(`${WEB_ORIGIN}/onboarding`);
    await expect(
      page.getByRole("heading", { name: "No active workspaces yet" }),
    ).toBeVisible();
    await assertZeroSevereAxeViolations(page, "/onboarding post-signup");

    const signupCookies = await page.context().cookies();
    const signupCookieHeader = signupCookies
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
    const logoutWithPending = await fetch(`${WEB_ORIGIN}/api/auth/logout`, {
      method: "POST",
      headers: {
        cookie: `${signupCookieHeader}; nech_pending_invite=stale-token`,
        origin: WEB_ORIGIN,
      },
    });
    expect(logoutWithPending.status).toBe(200);
    const logoutSetCookies = logoutWithPending.headers.getSetCookie();
    expect(
      logoutSetCookies.some(
        (header) =>
          header.startsWith("nech_pending_invite=;") &&
          header.toLowerCase().includes("max-age=0") &&
          header.toLowerCase().includes("httponly"),
      ),
    ).toBe(true);

    const [createdRow] = await admin<{ id: string }[]>`
      select id::text as id
      from auth.users
      where email = ${signupEmail}
      limit 1`;
    if (createdRow !== undefined) {
      createdUserIds.push(createdRow.id);
    }
  });

  test("[control:web-b06-csrf] [control:web-b06-session] [control:web-b06-threads] [control:web-b06-a11y] two people share a Thread with broadcast, Mentions, unread marks and safe retries, and a foreign origin gets 403", async ({
    browser,
  }) => {
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
    const rootToken = `b06root${suffix}`;
    const threadOnlyToken = `b06threadonly${suffix}`;
    const broadcastToken = `b06broadcast${suffix}`;
    const privateSecretToken = `b06privsecret${suffix}`;
    const collabSlug = `b06-collab-${suffix}`;
    const secretSlug = `b06-secret-${suffix}`;

    const unauthEndpoints: readonly {
      readonly method: "GET" | "POST" | "PATCH" | "DELETE";
      readonly url: string;
      readonly body?: string;
    }[] = [
      {
        method: "GET",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages/thread?conversationId=${fixture.convGeneralId}&threadRootMessageId=${randomUUID()}`,
      },
      {
        method: "GET",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages/revisions?conversationId=${fixture.convGeneralId}&messageId=${randomUUID()}`,
      },
      {
        method: "GET",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages/search?query=hello`,
      },
      {
        method: "POST",
        url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/conversations/read`,
        body: JSON.stringify({ conversationId: fixture.convGeneralId }),
      },
    ];
    for (const ep of unauthEndpoints) {
      const res = await fetch(ep.url, {
        method: ep.method,
        ...(ep.method !== "GET"
          ? {
              headers: {
                origin: WEB_ORIGIN,
                "content-type": "application/json",
              },
            }
          : {}),
        ...(ep.body !== undefined ? { body: ep.body } : {}),
      });
      expect(res.status, `unauth ${ep.method} ${ep.url}`).toBe(401);
      expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    }

    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const bobContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const bobPage = await bobContext.newPage();
    const { pageErrors, consoleErrors } = collectPageErrors([
      alicePage,
      bobPage,
    ]);

    try {
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
      );
      await expect(
        alicePage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();

      const aliceCookies = await aliceContext.cookies(WEB_ORIGIN);
      const aliceCookieHeader = aliceCookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");

      const b06CsrfChecks: readonly {
        readonly method: "PATCH" | "DELETE" | "POST";
        readonly url: string;
        readonly body?: string;
      }[] = [
        {
          method: "PATCH",
          url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
          body: JSON.stringify({
            conversationId: fixture.convGeneralId,
            messageId: randomUUID(),
            blocks: [{ type: "text", text: "CSRF edit blocked" }],
          }),
        },
        {
          method: "DELETE",
          url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages?conversationId=${fixture.convGeneralId}&messageId=${randomUUID()}`,
        },
        {
          method: "POST",
          url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/conversations/read`,
          body: JSON.stringify({ conversationId: fixture.convGeneralId }),
        },
      ];
      for (const check of b06CsrfChecks) {
        for (const badOrigin of ["https://evil.example", undefined]) {
          const res = await fetch(check.url, {
            method: check.method,
            headers: {
              cookie: aliceCookieHeader,
              [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
              ...(badOrigin !== undefined ? { origin: badOrigin } : {}),
              ...(check.body !== undefined
                ? { "content-type": "application/json" }
                : {}),
            },
            ...(check.body !== undefined ? { body: check.body } : {}),
          });
          expect(res.status, `csrf ${check.method} ${check.url}`).toBe(403);
        }
      }

      const deleteWithBodyRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages?conversationId=${fixture.convGeneralId}&messageId=${randomUUID()}`,
        {
          method: "DELETE",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ messageId: randomUUID() }),
        },
      );
      expect(deleteWithBodyRes.status).toBe(400);

      await alicePage.getByRole("button", { name: "Create channel" }).click();
      await alicePage.getByLabel("Channel name").fill("B06 Collab");
      await alicePage.getByLabel("Channel slug").fill(collabSlug);
      await alicePage
        .getByLabel("Purpose (optional)")
        .fill("Threads, mentions, revisions, search, unread");
      await alicePage
        .getByRole("button", { name: "Create channel" })
        .last()
        .click();
      await expect(alicePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${collabSlug}`,
      );

      await alicePage.getByRole("button", { name: "Create channel" }).click();
      await alicePage.getByLabel("Channel name").fill("B06 Secret");
      await alicePage.getByLabel("Channel slug").fill(secretSlug);
      await alicePage.getByRole("combobox", { name: "Visibility" }).click();
      await alicePage.getByRole("option", { name: /Private/i }).click();
      await alicePage
        .getByRole("button", { name: "Create channel" })
        .last()
        .click();
      await expect(alicePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${secretSlug}`,
      );
      await alicePage
        .getByLabel(`Message #${secretSlug}`)
        .fill(`Private founders note ${privateSecretToken}`);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage
          .getByTestId("message-body")
          .filter({ hasText: privateSecretToken }),
      ).toBeVisible();

      await signInAs(
        bobPage,
        fixture.bobEmail,
        fixture.bobPassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}`)}`,
      );
      await expect(bobPage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${fixture.wsASlug}`),
      );
      await expect(bobPage.getByTestId("realtime-status")).toHaveText("Live");
      const browseCollab = bobPage
        .locator("li")
        .filter({ hasText: collabSlug });
      await expect(browseCollab).toBeVisible();
      await browseCollab.getByRole("button", { name: "Join" }).click();
      await expect(bobPage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${collabSlug}`,
      );

      const readGate = Promise.withResolvers<void>();
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/conversations/read`,
        async (route) => {
          await readGate.promise;
          await route.continue();
        },
      );
      const bobPosition = async () => {
        const [row] = await admin<{ position: string }[]>`
          select cm.last_read_sequence::text as position
          from public.conversation_members cm
          join public.participants p on p.id = cm.participant_id
          join public.channels c on c.conversation_id = cm.conversation_id
          where c.slug = ${collabSlug}
            and c.workspace_id = ${fixture.wsAId}::uuid
            and p.user_id = ${fixture.bobUserId}::uuid`;
        return row?.position;
      };
      await bobPage.goto("about:blank");

      await alicePage.goto(`/w/${fixture.wsASlug}/channels/${collabSlug}`);
      await expect(
        alicePage.getByRole("heading", { name: `#${collabSlug}`, exact: true }),
      ).toBeVisible();

      await alicePage
        .getByLabel("Message #" + collabSlug)
        .pressSequentially("Launch plan " + rootToken + " for @bob");
      await alicePage.getByRole("option", { name: /bob-colleague/i }).click();
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage.getByTestId("message-body").filter({ hasText: rootToken }),
      ).toBeVisible();
      await expect(
        alicePage
          .getByTestId("mention-link")
          .filter({ hasText: "@bob-colleague" }),
      ).toBeVisible();

      const initialThreadReplyToken = `b06initreply${suffix}`;
      await alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: rootToken }),
        })
        .getByRole("button", { name: "Reply in thread" })
        .click();
      const aliceInitialDrawer = alicePage.getByTestId("thread-drawer");
      await expect(aliceInitialDrawer).toBeVisible();
      await aliceInitialDrawer
        .getByLabel("Reply in thread")
        .fill(`Unseen thread reply ${initialThreadReplyToken}`);
      await aliceInitialDrawer
        .getByRole("button", { name: "Send reply" })
        .click();
      await expect(
        aliceInitialDrawer
          .getByTestId("thread-message-body")
          .filter({ hasText: initialThreadReplyToken }),
      ).toBeVisible();
      await aliceInitialDrawer
        .getByRole("button", { name: "Close thread" })
        .click();

      await bobPage.goto(`/w/${fixture.wsASlug}/channels/${collabSlug}`);
      await expect(bobPage.getByText(rootToken)).toBeVisible();
      await expect(bobPage.getByTestId("unread-badge").first()).toContainText(
        "2 (@1)",
      );
      expect(await bobPosition()).toBe("0");
      readGate.resolve();
      await expect.poll(bobPosition).toBe("1");
      await expect(bobPage.getByTestId("unread-badge").first()).toContainText(
        "1",
      );
      const notice = bobPage.getByTestId("unread-notice");
      await expect(notice).toContainText("1 new reply in Threads");
      await bobPage.waitForTimeout(1_000);
      expect(await bobPosition()).toBe("1");

      await bobPage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: bobPage
            .getByTestId("message-body")
            .filter({ hasText: rootToken }),
        })
        .getByRole("button", { name: /1 reply/i })
        .click();
      await expect(
        bobPage.getByTestId("thread-drawer").getByText(initialThreadReplyToken),
      ).toBeVisible();
      await expect.poll(bobPosition).toBe("2");
      await expect(notice).toHaveCount(0);
      await expect(
        bobPage
          .getByRole("link", { name: new RegExp(collabSlug) })
          .getByTestId("unread-badge"),
      ).toHaveCount(0);
      await bobPage.unroute(
        `**/api/workspaces/${fixture.wsASlug}/conversations/read`,
      );
      await bobPage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      await bobPage.reload();
      await expect(bobPage.getByTestId("mark-read-button")).toHaveCount(0);

      const secondRootToken = `b06root2${suffix}`;
      await bobPage
        .getByLabel(`Message #${collabSlug}`)
        .fill(`Second root ${secondRootToken}`);
      await bobPage.getByRole("button", { name: "Send message" }).click();
      await expect(
        bobPage
          .getByTestId("message-body")
          .filter({ hasText: secondRootToken }),
      ).toBeVisible();

      const rootCardBob = bobPage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: bobPage
            .getByTestId("message-body")
            .filter({ hasText: rootToken }),
        });
      const secondRootCardBob = bobPage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: bobPage
            .getByTestId("message-body")
            .filter({ hasText: secondRootToken }),
        });
      await expect(
        rootCardBob.getByRole("button", { name: "Edit" }),
      ).toHaveCount(0);
      await rootCardBob.getByRole("button", { name: /1 reply/i }).click();

      const threadDrawer = bobPage.getByTestId("thread-drawer");
      await expect(threadDrawer).toBeVisible();
      await assertZeroAxeViolations(
        bobPage,
        "B06 channel feed + thread drawer",
      );

      let releaseStaleReply: (() => void) | undefined;
      let markStaleReplyRequested: (() => void) | undefined;
      const staleReplyRequested = new Promise<void>((resolve) => {
        markStaleReplyRequested = resolve;
      });
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/messages`,
        async (route) => {
          if (route.request().method() !== "POST") {
            await route.continue();
            return;
          }
          markStaleReplyRequested?.();
          await new Promise<void>((resolve) => {
            releaseStaleReply = resolve;
          });
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ invalid: true }),
          });
        },
        { times: 1 },
      );

      await threadDrawer
        .getByLabel("Reply in thread")
        .fill("Stale thread A reply");
      await threadDrawer.getByRole("button", { name: "Send reply" }).click();
      await staleReplyRequested;

      await secondRootCardBob
        .getByRole("button", { name: "Reply in thread" })
        .click();
      await expect(threadDrawer.getByText(secondRootToken)).toBeVisible();
      releaseStaleReply?.();
      const unsentReply = threadDrawer.getByTestId("unsent-message");
      await expect(
        bobPage.getByText(/^A message to a thread in .+ waits for you$/),
      ).toBeVisible();
      await expect(unsentReply).toHaveCount(0);

      await rootCardBob.getByRole("button", { name: /1 reply/i }).click();
      await expect(threadDrawer.getByText(rootToken)).toBeVisible();
      await expect(unsentReply).toContainText("Stale thread A reply");
      await unsentReply.getByRole("button", { name: "Delete" }).click();
      await expect(unsentReply).toHaveCount(0);

      const reopenRetryKeys: string[] = [];
      let dropReopenOnce = true;
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/messages`,
        async (route) => {
          if (route.request().method() !== "POST") {
            await route.continue();
            return;
          }
          const bodyJson: unknown = route.request().postDataJSON();
          if (
            typeof bodyJson === "object" &&
            bodyJson !== null &&
            "idempotencyKey" in bodyJson &&
            typeof bodyJson.idempotencyKey === "string"
          ) {
            reopenRetryKeys.push(bodyJson.idempotencyKey);
          }
          if (dropReopenOnce) {
            dropReopenOnce = false;
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ invalid: true }),
            });
            return;
          }
          await route.continue();
        },
      );

      await threadDrawer
        .getByLabel("Reply in thread")
        .fill(`Thread only note ${threadOnlyToken}`);
      await threadDrawer.getByRole("button", { name: "Send reply" }).click();
      await expect(unsentReply).toHaveAttribute("data-status", "failed");
      await expect(threadDrawer.getByLabel("Reply in thread")).toHaveValue("");

      await threadDrawer.getByRole("button", { name: "Close thread" }).click();
      await expect(threadDrawer).toHaveCount(0);
      await rootCardBob.getByRole("button", { name: /1 reply/i }).click();
      await expect(threadDrawer).toBeVisible();
      await expect(unsentReply).toContainText(threadOnlyToken);
      await unsentReply.getByRole("button", { name: "Retry" }).click();
      await expect(
        threadDrawer
          .getByTestId("thread-message-body")
          .filter({ hasText: threadOnlyToken }),
      ).toBeVisible();
      await bobPage.unroute(`**/api/workspaces/${fixture.wsASlug}/messages`);
      expect(reopenRetryKeys.length).toBe(2);
      expect(reopenRetryKeys[0]).toBe(reopenRetryKeys[1]);

      const capturedReplyKeys: string[] = [];
      let simulatePostDropOnce = true;
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/messages`,
        async (route) => {
          if (route.request().method() !== "POST") {
            await route.continue();
            return;
          }
          const bodyJson: unknown = route.request().postDataJSON();
          if (
            typeof bodyJson === "object" &&
            bodyJson !== null &&
            "idempotencyKey" in bodyJson &&
            typeof bodyJson.idempotencyKey === "string"
          ) {
            capturedReplyKeys.push(bodyJson.idempotencyKey);
          }
          if (simulatePostDropOnce) {
            simulatePostDropOnce = false;
            await route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ invalid: true }),
            });
            return;
          }
          await route.continue();
        },
      );

      await threadDrawer
        .getByLabel("Reply in thread")
        .fill(`Channel broadcast update ${broadcastToken}`);
      await threadDrawer.getByLabel("Also send to channel").click();
      await threadDrawer.getByRole("button", { name: "Send reply" }).click();
      await expect(unsentReply).toHaveAttribute("data-status", "failed");
      const broadcastResponse = bobPage.waitForResponse(
        (response) =>
          response.url().endsWith("/messages") &&
          response.request().method() === "POST" &&
          response.ok(),
      );
      await unsentReply.getByRole("button", { name: "Retry" }).click();
      await expect(
        threadDrawer
          .getByTestId("thread-message-body")
          .filter({ hasText: broadcastToken })
          .first(),
      ).toBeVisible();
      await bobPage.unroute(`**/api/workspaces/${fixture.wsASlug}/messages`);
      expect(capturedReplyKeys.length).toBe(2);
      expect(capturedReplyKeys[0]).toBe(capturedReplyKeys[1]);

      const sent: unknown = await (await broadcastResponse).json();
      if (!isRecord(sent) || typeof sent.id !== "string")
        throw new Error("Missing broadcast message ID");
      const feed = bobPage.getByTestId("message-feed");
      const broadcastRow = feed.locator('[data-message-id="' + sent.id + '"]');
      await expect(broadcastRow).toBeVisible();
      await expect(broadcastRow.getByTestId("message-body")).toContainText(
        broadcastToken,
      );
      const rootId = await rootCardBob.getAttribute("data-message-id");
      await expect(
        feed
          .locator('[data-message-id="' + rootId + '"]')
          .getByTestId("latest-reply"),
      ).toContainText(broadcastToken);
      await expect(
        feed.getByTestId("message-body").filter({ hasText: threadOnlyToken }),
      ).toHaveCount(0);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
      await closeContext(bobContext);
    }
  });

  test("[control:web-b06-edit-delete] [control:web-b06-search-unread] an edit keeps its history, search follows edits, deletes and private channels, and replies outlive a deleted root", async ({
    browser,
  }) => {
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
    const rootToken = `b06root${suffix}`;
    const editedToken = `b06edited${suffix}`;
    const threadOnlyToken = `b06threadonly${suffix}`;
    const broadcastToken = `b06broadcast${suffix}`;
    const privateSecretToken = `b06privsecret${suffix}`;
    const collabSlug = `b06-collab-${suffix}`;

    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const bobContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const bobPage = await bobContext.newPage();
    const { pageErrors, consoleErrors } = collectPageErrors([
      alicePage,
      bobPage,
    ]);

    try {
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
      );
      await expect(
        alicePage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();

      const aliceCookies = await aliceContext.cookies(WEB_ORIGIN);
      const aliceCookieHeader = aliceCookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");

      await signInAs(
        bobPage,
        fixture.bobEmail,
        fixture.bobPassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}`)}`,
      );
      await expect(bobPage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${fixture.wsASlug}`),
      );

      const bobCookies = await bobContext.cookies(WEB_ORIGIN);
      const bobCookieHeader = bobCookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");
      const post = async (
        cookie: string,
        path: string,
        body: Readonly<Record<string, unknown>>,
      ): Promise<Readonly<Record<string, unknown>>> => {
        const res = await fetch(
          `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/${path}`,
          {
            method: "POST",
            headers: {
              cookie,
              [EXPECTED_PERSON_ID_HEADER]:
                cookie === bobCookieHeader
                  ? fixture.bobUserId
                  : fixture.aliceUserId,
              origin: WEB_ORIGIN,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          },
        );
        expect(res.ok, `POST ${path} answered ${res.status}`).toBe(true);
        const answer: unknown = await res.json();
        if (!isRecord(answer)) throw new Error(`POST ${path} gave no object`);
        return answer;
      };
      const collab = await post(aliceCookieHeader, "channels", {
        name: "B06 Collab",
        slug: collabSlug,
        kind: "public_channel",
      });
      await post(bobCookieHeader, "channels/join", {
        conversationId: collab.conversationId,
      });
      const secret = await post(aliceCookieHeader, "channels", {
        name: "B06 Secret",
        slug: `b06-secret-${suffix}`,
        kind: "private_channel",
      });
      await post(aliceCookieHeader, "messages", {
        conversationId: secret.conversationId,
        idempotencyKey: `edit-secret-${suffix}`,
        blocks: [
          { type: "text", text: `Private founders note ${privateSecretToken}` },
        ],
      });
      const { id: rootId } = await post(aliceCookieHeader, "messages", {
        conversationId: collab.conversationId,
        idempotencyKey: `edit-root-${suffix}`,
        blocks: [{ type: "text", text: `Launch plan ${rootToken}` }],
      });
      for (const [index, reply] of [
        { cookie: aliceCookieHeader, text: "First reply", broadcast: false },
        { cookie: bobCookieHeader, text: threadOnlyToken, broadcast: false },
        { cookie: bobCookieHeader, text: broadcastToken, broadcast: true },
      ].entries()) {
        await post(reply.cookie, "messages", {
          conversationId: collab.conversationId,
          idempotencyKey: `edit-reply-${index}-${suffix}`,
          threadRootMessageId: rootId,
          broadcastToChannel: reply.broadcast,
          blocks: [{ type: "text", text: reply.text }],
        });
      }
      await bobPage.goto(`/w/${fixture.wsASlug}/channels/${collabSlug}`);
      await expect(
        bobPage.getByRole("heading", { name: `#${collabSlug}`, exact: true }),
      ).toBeVisible();

      await alicePage.goto(`/w/${fixture.wsASlug}/channels/${collabSlug}`);
      const collabShellRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/shell?channel=${encodeURIComponent(collabSlug)}`,
        { headers: { cookie: aliceCookieHeader, accept: "application/json" } },
      );
      expect(collabShellRes.status).toBe(200);
      const collabShellRaw: unknown = await collabShellRes.json();
      const collabConvId =
        typeof collabShellRaw === "object" &&
        collabShellRaw !== null &&
        "activeChannel" in collabShellRaw &&
        typeof collabShellRaw.activeChannel === "object" &&
        collabShellRaw.activeChannel !== null &&
        "conversationId" in collabShellRaw.activeChannel &&
        typeof collabShellRaw.activeChannel.conversationId === "string"
          ? collabShellRaw.activeChannel.conversationId
          : undefined;
      let rootMsgId: string | undefined;
      if (
        typeof collabShellRaw === "object" &&
        collabShellRaw !== null &&
        "messages" in collabShellRaw &&
        Array.isArray(collabShellRaw.messages)
      ) {
        for (const item of collabShellRaw.messages) {
          if (
            typeof item === "object" &&
            item !== null &&
            "id" in item &&
            typeof item.id === "string" &&
            "blocks" in item &&
            Array.isArray(item.blocks) &&
            item.blocks.some(
              (b: unknown) =>
                typeof b === "object" &&
                b !== null &&
                "text" in b &&
                typeof b.text === "string" &&
                b.text.includes(rootToken),
            )
          ) {
            rootMsgId = item.id;
            break;
          }
        }
      }
      expect(collabConvId).toBeDefined();
      expect(rootMsgId).toBeDefined();

      const rootCardAlice = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: rootToken }),
        });
      await rootCardAlice.getByRole("button", { name: "Edit" }).click();

      const concurrentPatch = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "PATCH",
          headers: {
            origin: WEB_ORIGIN,
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            conversationId: collabConvId,
            messageId: rootMsgId,
            blocks: [
              { type: "text", text: `Launch plan concurrent ${rootToken} v1` },
            ],
            expectedRevision: 0,
          }),
        },
      );
      expect(concurrentPatch.status).toBe(200);

      const syncTriggerToken = `b06sync${suffix}`;
      await alicePage
        .getByLabel(`Message #${collabSlug}`)
        .fill(`Sync ${syncTriggerToken}`);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage
          .getByTestId("message-body")
          .filter({ hasText: syncTriggerToken }),
      ).toBeVisible();

      let capturedStaleExpectedRev: number | undefined;
      await alicePage.route(
        `**/api/workspaces/${fixture.wsASlug}/messages`,
        async (route) => {
          if (route.request().method() !== "PATCH") {
            await route.continue();
            return;
          }
          const bodyJson: unknown = route.request().postDataJSON();
          if (
            typeof bodyJson === "object" &&
            bodyJson !== null &&
            "expectedRevision" in bodyJson &&
            typeof bodyJson.expectedRevision === "number"
          ) {
            capturedStaleExpectedRev = bodyJson.expectedRevision;
          }
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ invalid: true }),
          });
        },
        { times: 1 },
      );

      await expect(alicePage.getByLabel("Edit message")).toHaveValue(
        `Launch plan concurrent ${rootToken} v1`,
      );
      await alicePage
        .getByLabel("Edit message")
        .fill(`Stale draft overwrite ${editedToken}`);
      await alicePage.getByRole("button", { name: "Save changes" }).click();
      await expect(
        alicePage.getByText("Received an invalid edit response."),
      ).toBeVisible();
      expect(capturedStaleExpectedRev).toBe(1);

      await alicePage.getByRole("button", { name: "Cancel" }).click();
      const refreshedRootCardAlice = alicePage
        .getByTestId("message-feed")
        .locator('[data-message-id="' + rootId + '"]');
      await expect(
        refreshedRootCardAlice.getByTestId("message-body"),
      ).toContainText("concurrent " + rootToken + " v1");
      await refreshedRootCardAlice
        .getByRole("button", { name: "Edit" })
        .click();
      await alicePage
        .getByLabel("Edit message")
        .fill(`Launch plan revised ${editedToken}`);
      await alicePage.getByRole("button", { name: "Save changes" }).click();
      await expect(alicePage.getByLabel("Edit message")).toHaveCount(0);
      await expect(alicePage.getByText(editedToken)).toBeVisible();
      await expect(
        alicePage
          .getByTestId("message-feed")
          .getByTestId("message-item")
          .filter({
            has: alicePage
              .getByTestId("message-body")
              .filter({ hasText: editedToken }),
          })
          .getByTestId("edited-badge"),
      ).toBeVisible();

      await bobPage.reload();
      const editedCardBob = bobPage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: bobPage
            .getByTestId("message-body")
            .filter({ hasText: editedToken }),
        });
      await editedCardBob.getByRole("button", { name: "View history" }).click();
      await expect(
        bobPage.getByRole("heading", { name: "Edit history" }),
      ).toBeVisible();
      await expect(bobPage.getByTestId("revision-current")).toContainText(
        editedToken,
      );
      await expect(bobPage.getByTestId("revision-item").first()).toContainText(
        rootToken,
      );
      await assertZeroAxeViolations(bobPage, "B06 revision history dialog");
      await bobPage.getByRole("button", { name: "Close" }).click();

      await bobPage.getByTestId("open-search-button").click();
      await expect(
        bobPage.getByRole("heading", { name: "Search messages" }),
      ).toBeVisible();
      await bobPage.getByLabel("Search query").fill(editedToken);
      await bobPage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(bobPage.getByTestId("search-hit").first()).toContainText(
        editedToken,
      );
      await assertZeroAxeViolations(bobPage, "B06 search dialog with hits");
      await bobPage
        .getByTestId("search-hit")
        .first()
        .getByRole("button", { name: "Open" })
        .click();
      await expect(
        bobPage.getByTestId("thread-drawer").getByText(editedToken),
      ).toBeVisible();
      await bobPage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      await bobPage.getByTestId("open-search-button").click();
      await bobPage.getByLabel("Search query").fill(rootToken);
      await bobPage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(bobPage.getByTestId("search-empty")).toBeVisible();

      await bobPage.getByLabel("Search query").fill(privateSecretToken);
      await bobPage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(bobPage.getByTestId("search-empty")).toBeVisible();
      await bobPage.getByRole("button", { name: "Close" }).click();

      const editedCardAlice = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: editedToken }),
        });
      await editedCardAlice.getByRole("button", { name: "Delete" }).click();
      await editedCardAlice
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await expect(
        alicePage.getByTestId("deleted-tombstone").first(),
      ).toBeVisible();
      await expect(alicePage.getByText(editedToken)).toHaveCount(0);

      const tombstoneCard = alicePage
        .getByTestId("message-feed")
        .locator('[data-message-id="' + rootId + '"]');
      await expect(tombstoneCard.getByTestId("deleted-tombstone")).toHaveText(
        "This message was deleted.",
      );
      await expect(
        tombstoneCard.getByRole("button", { name: "Edit" }),
      ).toHaveCount(0);
      await expect(
        tombstoneCard.getByRole("button", { name: "View history" }),
      ).toHaveCount(0);
      await tombstoneCard.getByRole("button", { name: /3 replies/i }).click();
      const aliceThreadDrawer = alicePage.getByTestId("thread-drawer");
      await expect(
        aliceThreadDrawer.getByText("The root message was deleted."),
      ).toBeVisible();
      await expect(aliceThreadDrawer.getByText(threadOnlyToken)).toBeVisible();
      await expect(aliceThreadDrawer.getByText(broadcastToken)).toBeVisible();
      await assertZeroAxeViolations(
        alicePage,
        "B06 deleted tombstone + surviving thread replies",
      );

      await bobPage.reload();
      await bobPage.getByTestId("open-search-button").click();
      await bobPage.getByLabel("Search query").fill(editedToken);
      await bobPage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(bobPage.getByTestId("search-empty")).toBeVisible();
      await bobPage.getByRole("button", { name: "Close" }).click();

      await alicePage
        .getByRole("button", { name: "New direct message" })
        .click();
      await alicePage
        .getByRole("dialog")
        .getByRole("button", { name: /Bob Colleague/i })
        .click();
      await alicePage.getByRole("button", { name: "Start DM" }).click();
      await expect(alicePage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${fixture.wsASlug}/dm/[0-9a-f-]{36}`),
      );
      const dmRootText = `DM thread root ${suffix}`;
      await alicePage.getByLabel(/Message Bob Colleague/i).fill(dmRootText);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage.getByTestId("message-body").filter({ hasText: dmRootText }),
      ).toBeVisible();
      const dmRootCard = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: dmRootText }),
        });
      await dmRootCard.getByRole("button", { name: "Reply in thread" }).click();
      const dmThreadDrawer = alicePage.getByTestId("thread-drawer");
      await expect(dmThreadDrawer).toBeVisible();
      await expect(
        dmThreadDrawer.getByLabel("Also send to channel"),
      ).toHaveCount(0);
      await assertZeroAxeViolations(alicePage, "B06 DM thread drawer");

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
      await closeContext(bobContext);
    }
  });

  test("[control:web-b06-long-thread] a Thread with 101 replies loads each page, opens from search, and keeps a newer edit when an old page arrives late", async ({
    browser,
  }) => {
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    let allowSimulated503Console = false;
    const { pageErrors, consoleErrors } = collectPageErrors(
      [alicePage],
      (text) => allowSimulated503Console && text.includes("503"),
    );

    try {
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
      );
      await expect(
        alicePage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();

      const deepSlug = `b06-deep-${suffix}`;
      const deepRootToken = `b06deeproot${suffix}`;
      const deepReply1Token = `b06deeprep1${suffix}`;
      const deepReply101Token = `b06deeprep101${suffix}`;
      const deepConvId = randomUUID();
      const deepRootId = randomUUID();
      const deepAdmin = postgres(ADMIN_DB_URL, { max: 2, onnotice: () => {} });
      try {
        const partRows = await deepAdmin<{ id: string; user_id: string }[]>`
          select id, user_id
            from public.participants
           where workspace_id = ${fixture.wsAId}::uuid
             and user_id in (${fixture.aliceUserId}::uuid, ${fixture.bobUserId}::uuid)
        `;
        const alicePartId = partRows.find(
          (row) => row.user_id === fixture.aliceUserId,
        )?.id;
        const bobPartId = partRows.find(
          (row) => row.user_id === fixture.bobUserId,
        )?.id;
        expect(alicePartId).toBeDefined();
        expect(bobPartId).toBeDefined();
        if (alicePartId === undefined || bobPartId === undefined) return;

        await deepAdmin`
          insert into public.conversations (id, workspace_id, kind, last_sequence)
          values (${deepConvId}::uuid, ${fixture.wsAId}::uuid, 'public_channel', 102)
        `;
        await deepAdmin`
          insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
          values (${deepConvId}::uuid, ${fixture.wsAId}::uuid, ${deepSlug}, 'Deep Thread Room', 'Pagination and search verification')
        `;
        await deepAdmin`
          insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
            (${fixture.wsAId}::uuid, ${deepConvId}::uuid, ${alicePartId}::uuid, 'owner'),
            (${fixture.wsAId}::uuid, ${deepConvId}::uuid, ${bobPartId}::uuid, 'member')
        `;
        await deepAdmin`
          insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
          values (
            ${deepRootId}::uuid,
            ${fixture.wsAId}::uuid,
            ${deepConvId}::uuid,
            ${alicePartId}::uuid,
            1,
            ${`deep-root-${suffix}`},
            'deep-root-hash',
            ${JSON.stringify([{ type: "text", text: `Deep thread root ${deepRootToken}` }])}::text::jsonb
          )
        `;
        await deepAdmin`
          insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, broadcast_to_channel)
          select
            gen_random_uuid(),
            ${fixture.wsAId}::uuid,
            ${deepConvId}::uuid,
            ${alicePartId}::uuid,
            g + 1,
            ${`deep-rep-${suffix}-`} || g::text,
            'deep-rep-hash-' || g::text,
            case
              when g = 1 then ${JSON.stringify([{ type: "text", text: `Deep reply 1 ${deepReply1Token}` }])}::text::jsonb
              when g = 101 then ${JSON.stringify([{ type: "text", text: `Deep reply 101 ${deepReply101Token}` }])}::text::jsonb
              else jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Deep filler reply ' || g::text))
            end,
            ${deepRootId}::uuid,
            false
          from generate_series(1, 101) as g
        `;
      } finally {
        await deepAdmin.end({ timeout: 5 });
      }

      await alicePage.goto(`/w/${fixture.wsASlug}/channels/${deepSlug}`);
      await expect(alicePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );
      const deepRootCard = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: deepRootToken }),
        });
      await expect(deepRootCard).toBeVisible();
      await deepRootCard.getByRole("button", { name: /101 replies/i }).click();
      const deepDrawer = alicePage.getByTestId("thread-drawer");
      await expect(deepDrawer.getByText(deepReply1Token)).toBeVisible();
      const loadMoreBtn = deepDrawer.getByTestId("load-more-thread-replies");
      await expect(loadMoreBtn).toBeVisible();

      allowSimulated503Console = true;
      await alicePage.route(
        (url) =>
          url.pathname ===
            `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
          url.searchParams.has("afterSequence"),
        async (route) => {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "Transient thread pagination outage.",
              },
            }),
          });
        },
        { times: 1 },
      );
      await loadMoreBtn.click();
      await expect(
        deepDrawer.getByText("Transient thread pagination outage."),
      ).toBeVisible();
      allowSimulated503Console = false;
      await expect(deepDrawer.getByText(deepRootToken)).toBeVisible();
      await expect(deepDrawer.getByText(deepReply1Token)).toBeVisible();
      await expect(loadMoreBtn).toBeVisible();

      await loadMoreBtn.click();
      await expect(deepDrawer.getByText(deepReply101Token)).toBeVisible();
      await expect(
        deepDrawer.getByText("Transient thread pagination outage."),
      ).toHaveCount(0);
      await deepDrawer.getByRole("button", { name: "Close thread" }).click();

      await alicePage.getByTestId("open-search-button").click();
      await alicePage.getByLabel("Search query").fill(deepReply101Token);
      await alicePage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(alicePage.getByTestId("search-hit").first()).toContainText(
        deepReply101Token,
      );
      await alicePage
        .getByTestId("search-hit")
        .first()
        .getByRole("button", { name: "Open" })
        .click();
      await expect(
        alicePage.getByTestId("thread-drawer").getByText(deepReply101Token),
      ).toBeVisible();
      await alicePage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      await alicePage.goto(`/w/${fixture.wsASlug}/channels/general`);
      await expect(
        alicePage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();
      await alicePage.getByTestId("open-search-button").click();
      await alicePage.getByLabel("Search query").fill(deepReply101Token);
      await alicePage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(alicePage.getByTestId("search-hit").first()).toContainText(
        deepReply101Token,
      );
      await alicePage
        .getByTestId("search-hit")
        .first()
        .getByRole("button", { name: "Open" })
        .click();
      await expect(alicePage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${deepSlug}`),
      );
      await expect(
        alicePage.getByTestId("thread-drawer").getByText(deepReply101Token),
      ).toBeVisible();
      await alicePage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      const deepRootEditedToken = `b06deepedited${suffix}`;
      const mainDeepRootCard = alicePage.locator(
        `[data-testid="message-item"][data-message-id="${deepRootId}"]`,
      );
      await mainDeepRootCard
        .getByRole("button", { name: /101 replies/i })
        .click();
      const staleLoadMoreBtn = alicePage
        .getByTestId("thread-drawer")
        .getByTestId("load-more-thread-replies");
      await expect(staleLoadMoreBtn).toBeVisible();

      let releaseStaleLoadMore: (() => void) | undefined;
      let markStaleLoadMoreCaptured: (() => void) | undefined;
      const staleLoadMoreCaptured = new Promise<void>((resolve) => {
        markStaleLoadMoreCaptured = resolve;
      });
      await alicePage.route(
        (url) =>
          url.pathname ===
            `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
          url.searchParams.has("afterSequence"),
        async (route) => {
          const staleResponse = await route.fetch();
          const staleBody = await staleResponse.text();
          markStaleLoadMoreCaptured?.();
          await new Promise<void>((resolve) => {
            releaseStaleLoadMore = resolve;
          });
          await route
            .fulfill({
              status: staleResponse.status(),
              contentType: "application/json",
              body: staleBody,
            })
            .catch(() => undefined);
        },
        { times: 1 },
      );

      await staleLoadMoreBtn.click();
      await staleLoadMoreCaptured;

      await mainDeepRootCard.getByRole("button", { name: "Edit" }).click();
      await mainDeepRootCard
        .getByLabel("Edit message")
        .fill(`Deep root edited from feed ${deepRootEditedToken}`);
      await mainDeepRootCard
        .getByRole("button", { name: "Save changes" })
        .click();
      await expect(mainDeepRootCard.getByLabel("Edit message")).toHaveCount(0);
      await expect(
        alicePage.getByTestId("thread-drawer").getByText(deepRootEditedToken),
      ).toBeVisible();

      releaseStaleLoadMore?.();
      await alicePage.waitForTimeout(300);
      await expect(
        alicePage.getByTestId("thread-drawer").getByText(deepRootEditedToken),
      ).toBeVisible();
      await expect(
        alicePage.getByTestId("thread-drawer").getByText(deepReply101Token),
      ).toBeVisible();

      await mainDeepRootCard.getByRole("button", { name: "Delete" }).click();
      await mainDeepRootCard
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await expect(
        alicePage
          .getByTestId("thread-drawer")
          .getByText("The root message was deleted."),
      ).toBeVisible();
      await alicePage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
    }
  });

  test("[control:web-b06-read-marker] the read position stops at the last Message that the person saw and keeps a later Message unread until it shows", async ({
    browser,
  }) => {
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const bobContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const bobPage = await bobContext.newPage();
    const { pageErrors, consoleErrors } = collectPageErrors([
      alicePage,
      bobPage,
    ]);

    try {
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}/channels/general`)}`,
      );
      await expect(
        alicePage.getByRole("heading", { name: "#general", exact: true }),
      ).toBeVisible();

      const aliceCookies = await aliceContext.cookies(WEB_ORIGIN);
      const aliceCookieHeader = aliceCookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");

      await signInAs(
        bobPage,
        fixture.bobEmail,
        fixture.bobPassword,
        `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}`)}`,
      );
      await expect(bobPage).toHaveURL(
        new RegExp(`${WEB_ORIGIN}/w/${fixture.wsASlug}`),
      );

      const staleReadSlug = `b06-stale-read-${suffix}`;
      const staleCreateRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            name: "Stale Read Guard",
            slug: staleReadSlug,
            kind: "public_channel",
          }),
        },
      );
      expect(staleCreateRes.status).toBe(201);
      const staleCreateRaw: unknown = await staleCreateRes.json();
      const staleConvId =
        typeof staleCreateRaw === "object" &&
        staleCreateRaw !== null &&
        "conversationId" in staleCreateRaw &&
        typeof staleCreateRaw.conversationId === "string"
          ? staleCreateRaw.conversationId
          : "";
      expect(staleConvId).not.toBe("");

      const bobCookies = await bobContext.cookies(WEB_ORIGIN);
      const bobCookieHeader = bobCookies
        .map((c) => `${c.name}=${c.value}`)
        .join("; ");
      const bobJoinStaleRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels/join`,
        {
          method: "POST",
          headers: {
            cookie: bobCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.bobUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ conversationId: staleConvId }),
        },
      );
      expect(bobJoinStaleRes.status).toBe(200);

      const staleRoot1Token = `b06staleroot1${suffix}`;
      const staleReply1Token = `b06stalereply1${suffix}`;
      const staleRoot2UnseenToken = `b06staleroot2unseen${suffix}`;
      const staleReply2Token = `b06stalereply2${suffix}`;

      const staleRoot1Res = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: staleConvId,
            idempotencyKey: `stale-root1-${suffix}`,
            blocks: [{ type: "text", text: `Root one ${staleRoot1Token}` }],
          }),
        },
      );
      expect(staleRoot1Res.status).toBe(201);
      const staleRoot1Raw: unknown = await staleRoot1Res.json();
      const staleRoot1Id =
        typeof staleRoot1Raw === "object" &&
        staleRoot1Raw !== null &&
        "id" in staleRoot1Raw &&
        typeof staleRoot1Raw.id === "string"
          ? staleRoot1Raw.id
          : "";
      expect(staleRoot1Id).not.toBe("");

      const staleReply1Res = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: staleConvId,
            idempotencyKey: `stale-reply1-${suffix}`,
            threadRootMessageId: staleRoot1Id,
            blocks: [{ type: "text", text: `Reply one ${staleReply1Token}` }],
          }),
        },
      );
      expect(staleReply1Res.status).toBe(201);

      const stalePauseGate = Promise.withResolvers<void>();
      await bobPage.route("**/v1/realtime/events**", async (route) => {
        await stalePauseGate.promise;
        await route.continue().catch(() => undefined);
      });

      const initialStaleShell = bobPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/workspaces/${fixture.wsASlug}/shell`) &&
          res.url().includes(`conversationId=${staleConvId}`) &&
          res.status() === 200,
      );
      await bobPage.goto(`/w/${fixture.wsASlug}/channels/${staleReadSlug}`);
      await initialStaleShell;
      const staleRoot1CardBob = bobPage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: bobPage
            .getByTestId("message-body")
            .filter({ hasText: staleRoot1Token }),
        });
      await expect(staleRoot1CardBob).toBeVisible();
      const staleNotice = bobPage.getByTestId("unread-notice");
      await expect(staleNotice).toContainText("1 new reply in Threads");
      await expect
        .poll(async () => {
          const [row] = await admin<{ position: string }[]>`
            select cm.last_read_sequence::text as position
            from public.conversation_members cm
            join public.participants p on p.id = cm.participant_id
            where cm.conversation_id = ${staleConvId}::uuid
              and p.user_id = ${fixture.bobUserId}::uuid`;
          return row?.position;
        })
        .toBe("1");
      await expect(
        bobPage
          .getByRole("link", { name: new RegExp(staleReadSlug) })
          .getByTestId("unread-badge"),
      ).toHaveText("1");

      const shellGate = Promise.withResolvers<void>();
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/shell?*`,
        async (route) => {
          await shellGate.promise;
          await route.continue();
        },
      );

      const staleRoot2Res = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: staleConvId,
            idempotencyKey: `stale-root2-${suffix}`,
            blocks: [
              {
                type: "text",
                text: `Root two unseen ${staleRoot2UnseenToken}`,
              },
            ],
          }),
        },
      );
      expect(staleRoot2Res.status).toBe(201);

      const staleReply2Res = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: staleConvId,
            idempotencyKey: `stale-reply2-${suffix}`,
            threadRootMessageId: staleRoot1Id,
            blocks: [{ type: "text", text: `Reply two ${staleReply2Token}` }],
          }),
        },
      );
      expect(staleReply2Res.status).toBe(201);

      const staleMarkReadSeqs: string[] = [];
      await bobPage.route(
        `**/api/workspaces/${fixture.wsASlug}/conversations/read`,
        async (route) => {
          if (route.request().method() === "POST") {
            const bodyJson: unknown = route.request().postDataJSON();
            if (
              typeof bodyJson === "object" &&
              bodyJson !== null &&
              "lastReadSequence" in bodyJson &&
              typeof bodyJson.lastReadSequence === "string"
            ) {
              staleMarkReadSeqs.push(bodyJson.lastReadSequence);
            }
          }
          await route.continue();
        },
      );

      await staleRoot1CardBob.getByRole("button", { name: /1 reply/i }).click();
      await expect(
        bobPage.getByTestId("thread-drawer").getByText(staleReply2Token),
      ).toBeVisible();
      await expect.poll(() => staleMarkReadSeqs).toEqual(["2"]);
      await bobPage.waitForTimeout(1_000);
      expect(staleMarkReadSeqs).toEqual(["2"]);
      await expect(bobPage.getByText(staleRoot2UnseenToken)).toHaveCount(0);
      shellGate.resolve();
      await expect(bobPage.getByText(staleRoot2UnseenToken)).toBeVisible();
      await expect.poll(() => staleMarkReadSeqs.at(-1)).toBe("4");
      await expect(staleNotice).toHaveCount(0);
      await expect(
        bobPage
          .getByRole("link", { name: new RegExp(staleReadSlug) })
          .getByTestId("unread-badge"),
      ).toHaveCount(0);
      await bobPage.unroute(
        `**/api/workspaces/${fixture.wsASlug}/conversations/read`,
      );
      stalePauseGate.resolve();
      await bobPage.unroute("**/v1/realtime/events**");
      await bobPage
        .getByTestId("thread-drawer")
        .getByRole("button", { name: "Close thread" })
        .click();

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
      await closeContext(bobContext);
    }
  });

  test("[control:web-realtime-flow] [control:web-realtime-draft] [control:web-realtime-revoke] two-human live browser SSE delivers sends, edits, deletes, threads, revisions, and unread badges without reloads, preserves drafts, blocks private leaks, and cuts off immediately on revocation", async ({
    browser,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const eveEmail = `eve-rt-${suffix}@nech.local`;
    const evePassword = `NechRt!${suffix}99`;
    const eveUserId = await createSupabaseUser(eveEmail, evePassword);
    const evePartId = randomUUID();
    const liveChannelSlug = `b07-live-${suffix}`;
    const liveChannelConvId = randomUUID();
    const privChannelSlug = `b07-priv-${suffix}`;
    const privChannelConvId = randomUUID();

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${evePartId}::uuid, ${fixture.wsAId}::uuid, 'human', 'member', ${eveUserId}::uuid, 'Eve Realtime')
    `;
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values
        (${liveChannelConvId}::uuid, ${fixture.wsAId}::uuid, 'public_channel', 0),
        (${privChannelConvId}::uuid, ${fixture.wsAId}::uuid, 'private_channel', 0)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
      values
        (${liveChannelConvId}::uuid, ${fixture.wsAId}::uuid, ${liveChannelSlug}, 'B07 Live', 'Live SSE acceptance channel'),
        (${privChannelConvId}::uuid, ${fixture.wsAId}::uuid, ${privChannelSlug}, 'B07 Secret', 'Private Alice-only channel')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      select ${fixture.wsAId}::uuid, ${fixture.convGeneralId}::uuid, ${evePartId}::uuid, 'member'
      union all
      select ${fixture.wsAId}::uuid, ${liveChannelConvId}::uuid, p.id, 'owner'
        from public.participants p
       where p.workspace_id = ${fixture.wsAId}::uuid
         and p.user_id = ${fixture.aliceUserId}::uuid
      union all
      select ${fixture.wsAId}::uuid, ${privChannelConvId}::uuid, p.id, 'owner'
        from public.participants p
       where p.workspace_id = ${fixture.wsAId}::uuid
         and p.user_id = ${fixture.aliceUserId}::uuid
      union all
      select ${fixture.wsAId}::uuid, ${liveChannelConvId}::uuid, ${evePartId}::uuid, 'member'
    `;

    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const eveContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const evePage = await eveContext.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const eveTicketRequests: string[] = [];
    const eveSseRequests: string[] = [];
    const eveSseResponses: { readonly url: string; readonly status: number }[] =
      [];

    const eveRefreshPaths = [
      "shell",
      "participants",
      "oversight/conversations",
      "reports",
    ];
    const eveWorkspaceRequests: string[] = [];
    let isEveRemoved = false;
    const isRefreshThatCrossedTheRemoval = (msg: ConsoleMessage): boolean =>
      isEveRemoved &&
      /status of 40[34] /.test(msg.text()) &&
      eveRefreshPaths.some(
        (path) =>
          new URL(msg.location().url).pathname ===
          `/api/workspaces/${fixture.wsASlug}/${path}`,
      );
    for (const p of [alicePage, evePage]) {
      p.on("pageerror", (err) => pageErrors.push(err.message));
      p.on("console", (msg) => {
        if (msg.type() !== "error") return;
        if (p === evePage && isRefreshThatCrossedTheRemoval(msg)) return;
        consoleErrors.push(`${msg.text()} ${msg.location().url}`);
      });
    }
    evePage.on("request", (req) => {
      if (req.url().includes(`/api/workspaces/${fixture.wsASlug}/`)) {
        eveWorkspaceRequests.push(req.url());
      }
      if (req.url().includes("/realtime/ticket")) {
        eveTicketRequests.push(req.url());
      }
      if (req.url().includes("/v1/realtime/events")) {
        eveSseRequests.push(req.url());
      }
    });
    evePage.on("response", (res) => {
      if (res.url().includes("/v1/realtime/events")) {
        eveSseResponses.push({ url: res.url(), status: res.status() });
      }
    });

    try {
      const liveChannelPath = `/w/${fixture.wsASlug}/channels/${liveChannelSlug}`;
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(liveChannelPath)}`,
      );
      await expect(alicePage).toHaveURL(`${WEB_ORIGIN}${liveChannelPath}`, {
        timeout: 10_000,
      });
      await expect(alicePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );

      const eveInitialTicketHeld = Promise.withResolvers<void>();
      const releaseEveInitialTicket = Promise.withResolvers<void>();
      await evePage.route(
        `**/api/workspaces/${fixture.wsASlug}/realtime/ticket`,
        async (route) => {
          eveInitialTicketHeld.resolve();
          await releaseEveInitialTicket.promise;
          await route.continue();
        },
        { times: 1 },
      );
      const eveInitialShellLoaded = evePage.waitForResponse(
        (res) =>
          res.url().includes(`/api/workspaces/${fixture.wsASlug}/shell`) &&
          res.url().includes("strict=1") &&
          res.status() === 200,
      );

      await signInAs(
        evePage,
        eveEmail,
        evePassword,
        `/login?next=${encodeURIComponent(liveChannelPath)}`,
      );
      await expect(evePage).toHaveURL(`${WEB_ORIGIN}${liveChannelPath}`, {
        timeout: 10_000,
      });
      await eveInitialShellLoaded;
      await eveInitialTicketHeld.promise;

      const composerLabel = `Message #${liveChannelSlug}`;
      const gapMessage = `Initial connect gap ${suffix}`;
      await alicePage.getByLabel(composerLabel).fill(gapMessage);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage.getByTestId("message-body").filter({ hasText: gapMessage }),
      ).toBeVisible({
        timeout: 10_000,
      });
      releaseEveInitialTicket.resolve();

      await expect(evePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );
      await expect(evePage.getByText(gapMessage)).toBeVisible({
        timeout: 5_000,
      });

      expect(eveSseResponses.some((r) => r.status === 200)).toBe(true);
      for (const sseUrl of eveSseRequests) {
        expect(sseUrl.startsWith(`${API_ORIGIN}/v1/realtime/events`)).toBe(
          true,
        );
        expect(sseUrl).not.toContain("ticket=");
      }

      await assertZeroAxeViolations(alicePage, "B07 live channel Alice");
      await assertZeroAxeViolations(evePage, "B07 live channel Eve");

      const liveHello = `Live hello ${suffix}`;
      await alicePage.getByLabel(composerLabel).fill(liveHello);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(evePage.getByText(liveHello)).toBeVisible({
        timeout: 10_000,
      });

      const eveOwnMsg = `Eve editable ${suffix}`;
      await evePage.getByLabel(composerLabel).fill(eveOwnMsg);
      await evePage.getByRole("button", { name: "Send message" }).click();
      await expect(alicePage.getByText(eveOwnMsg)).toBeVisible({
        timeout: 10_000,
      });

      const eveDraft = `Eve unsent draft ${suffix}`;
      await evePage.getByLabel(composerLabel).fill(eveDraft);

      const eveOwnCard = evePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: evePage
            .getByTestId("message-body")
            .filter({ hasText: eveOwnMsg }),
        });
      await eveOwnCard.getByRole("button", { name: "Edit" }).click();
      const eveEditInput = evePage.getByLabel("Edit message");
      const eveEditDraft = `Eve saved edit ${suffix}`;
      await eveEditInput.fill(eveEditDraft);

      const remoteBurst = `Remote burst ${suffix}`;
      await alicePage.getByLabel(composerLabel).fill(remoteBurst);
      await alicePage.getByRole("button", { name: "Send message" }).click();

      const aliceHelloCard = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: liveHello }),
        });
      await aliceHelloCard.getByRole("button", { name: "Edit" }).click();
      const liveEditedV1 = `Live edited v1 ${suffix}`;
      await alicePage.getByLabel("Edit message").fill(liveEditedV1);
      await alicePage.getByRole("button", { name: "Save changes" }).click();

      await expect(evePage.getByText(remoteBurst)).toBeVisible({
        timeout: 10_000,
      });
      await expect(evePage.getByText(liveEditedV1)).toBeVisible({
        timeout: 10_000,
      });
      await expect(evePage.getByLabel(composerLabel)).toHaveValue(eveDraft);
      await expect(evePage.getByLabel("Edit message")).toHaveValue(
        eveEditDraft,
      );

      await evePage.getByRole("button", { name: "Save changes" }).click();
      await expect(alicePage.getByText(eveEditDraft)).toBeVisible({
        timeout: 10_000,
      });

      const eveEditedCard = evePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: evePage
            .getByTestId("message-body")
            .filter({ hasText: liveEditedV1 }),
        });
      await eveEditedCard.getByRole("button", { name: "View history" }).click();
      await expect(evePage.getByTestId("revision-current")).toContainText(
        "Current (rev 1)",
      );

      const aliceEditedCard = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: liveEditedV1 }),
        });
      await aliceEditedCard.getByRole("button", { name: "Edit" }).click();
      const liveEditedV2 = `Live edited v2 ${suffix}`;
      await alicePage.getByLabel("Edit message").fill(liveEditedV2);
      await alicePage.getByRole("button", { name: "Save changes" }).click();

      await expect(evePage.getByTestId("revision-current")).toContainText(
        "Current (rev 2)",
        { timeout: 10_000 },
      );
      await expect(evePage.getByTestId("revision-current")).toContainText(
        liveEditedV2,
      );
      await assertZeroAxeViolations(
        evePage,
        "B07 open revisions dialog after live update",
      );
      await evePage.getByRole("button", { name: "Close" }).click();

      const eveV2Card = evePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: evePage
            .getByTestId("message-body")
            .filter({ hasText: liveEditedV2 }),
        });
      await eveV2Card.getByRole("button", { name: /Reply/i }).click();
      const eveThreadDrawer = evePage.getByTestId("thread-drawer");
      await expect(eveThreadDrawer).toBeVisible();
      const eveThreadDraft = `Eve unsent thread draft ${suffix}`;
      await eveThreadDrawer.getByLabel("Reply in thread").fill(eveThreadDraft);

      const aliceV2Card = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: liveEditedV2 }),
        });
      await aliceV2Card.getByRole("button", { name: /Reply/i }).click();
      const aliceThreadDrawer = alicePage.getByTestId("thread-drawer");
      const liveThreadReply = `Live thread reply ${suffix}`;
      await aliceThreadDrawer
        .getByLabel("Reply in thread")
        .fill(liveThreadReply);
      await aliceThreadDrawer
        .getByRole("button", { name: "Send reply" })
        .click();

      await expect(eveThreadDrawer.getByText(liveThreadReply)).toBeVisible({
        timeout: 10_000,
      });
      await expect(eveThreadDrawer.getByLabel("Reply in thread")).toHaveValue(
        eveThreadDraft,
      );
      await assertZeroAxeViolations(
        evePage,
        "B07 open thread drawer after live reply",
      );
      await eveThreadDrawer
        .getByRole("button", { name: "Close thread" })
        .click();
      await aliceThreadDrawer
        .getByRole("button", { name: "Close thread" })
        .click();

      const aliceBurstCard = alicePage
        .getByTestId("message-feed")
        .getByTestId("message-item")
        .filter({
          has: alicePage
            .getByTestId("message-body")
            .filter({ hasText: remoteBurst }),
        });
      await aliceBurstCard.getByRole("button", { name: "Delete" }).click();
      await aliceBurstCard
        .getByRole("button", { name: "Confirm delete" })
        .click();
      await expect(evePage.getByText(remoteBurst)).toHaveCount(0, {
        timeout: 10_000,
      });
      await expect(
        evePage.getByTestId("deleted-tombstone").first(),
      ).toBeVisible();

      await evePage
        .getByRole("link", { name: /^general\b/i })
        .first()
        .click();
      await expect(evePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
      );
      await expect(evePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );

      const unreadLiveMsg = `Unread live ping ${suffix}`;
      await alicePage.getByLabel(composerLabel).fill(unreadLiveMsg);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      const liveBadge = evePage.locator(
        `[data-testid="unread-badge"][data-conversation-id="${liveChannelConvId}"]`,
      );
      await expect(liveBadge).toBeVisible({ timeout: 10_000 });

      const privateLeakSentinel = `PRIVATE_LEAK_SENTINEL_${suffix}`;
      const aliceCookies = await aliceContext.cookies(WEB_ORIGIN);
      const aliceCookieHeader = aliceCookies
        .map((c) => `${c.name}=${c.value}`)
        .join("; ");
      const privPost = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: privChannelConvId,
            idempotencyKey: `b07-priv-${suffix}`,
            blocks: [{ type: "text", text: privateLeakSentinel }],
          }),
        },
      );
      expect(privPost.status).toBe(201);

      await evePage
        .getByRole("link", { name: new RegExp(liveChannelSlug, "i") })
        .first()
        .click();
      await expect(evePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${liveChannelSlug}`,
      );
      await expect(evePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );
      expect(await evePage.content()).not.toContain(privateLeakSentinel);

      await alicePage
        .getByRole("link", { name: /^general\b/i })
        .first()
        .click();
      await expect(alicePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/general`,
      );

      const eveRenameDraft = `Eve rename draft ${suffix}`;
      await evePage.getByLabel(composerLabel).fill(eveRenameDraft);

      const renamedSlug = `b07-renamed-${suffix}`;
      const renameRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels`,
        {
          method: "PATCH",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: liveChannelConvId,
            slug: renamedSlug,
            name: "B07 Live Renamed",
          }),
        },
      );
      expect(renameRes.status).toBe(200);
      await expect(evePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${renamedSlug}`,
        { timeout: 10_000 },
      );
      const renamedComposerLabel = `Message #${renamedSlug}`;
      await expect(evePage.getByLabel(renamedComposerLabel)).toBeVisible({
        timeout: 10_000,
      });
      await expect(evePage.getByLabel(renamedComposerLabel)).toHaveValue(
        eveRenameDraft,
      );
      await expect(
        evePage.getByText("Unable to refresh conversation"),
      ).toHaveCount(0);

      const aliceRenamedLink = alicePage
        .getByRole("link", { name: new RegExp(renamedSlug, "i") })
        .first();
      await expect(aliceRenamedLink).toBeVisible({ timeout: 10_000 });
      await aliceRenamedLink.click();
      await expect(alicePage).toHaveURL(
        `${WEB_ORIGIN}/w/${fixture.wsASlug}/channels/${renamedSlug}`,
        { timeout: 10_000 },
      );
      await expect(alicePage.getByLabel(renamedComposerLabel)).toBeVisible({
        timeout: 10_000,
      });

      const postRenameUnread = `Post rename unread ${suffix}`;
      await alicePage.getByLabel(renamedComposerLabel).fill(postRenameUnread);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(evePage.getByText(postRenameUnread)).toBeVisible({
        timeout: 10_000,
      });
      await expect(evePage.getByTestId("unread-badge")).toHaveCount(0, {
        timeout: 10_000,
      });
      await expect(evePage.getByTestId("mark-read-button")).toHaveCount(0);
      await expect(evePage.getByLabel(renamedComposerLabel)).toHaveValue(
        eveRenameDraft,
      );
      await expect(evePage.getByText("Not found")).toHaveCount(0);

      await expect(evePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );
      await expect(alicePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );
      await evePage.waitForTimeout(150);

      const ticketsBeforeRevoke = eveTicketRequests.length;
      const sseBeforeRevoke = eveSseRequests.length;

      isEveRemoved = true;
      await admin`
        update public.participants
           set revoked_at = clock_timestamp()
         where id = ${evePartId}::uuid
      `;

      await expect(evePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "revoked",
        { timeout: 10_000 },
      );
      await expect(evePage.getByTestId("realtime-revoked-alert")).toBeVisible();
      const requestsBeforeNotice = eveWorkspaceRequests.length;
      await assertZeroAxeViolations(evePage, "B07 realtime revoked alert");

      const postRevokeSecret = `POST_REVOKE_SECRET_${suffix}`;
      await alicePage.getByLabel(renamedComposerLabel).fill(postRevokeSecret);
      await alicePage.getByRole("button", { name: "Send message" }).click();
      await expect(
        alicePage
          .getByTestId("message-body")
          .filter({ hasText: postRevokeSecret }),
      ).toBeVisible({
        timeout: 10_000,
      });

      await evePage.waitForTimeout(1200);
      expect(eveTicketRequests.length).toBe(ticketsBeforeRevoke);
      expect(eveSseRequests.length).toBe(sseBeforeRevoke);
      expect(eveWorkspaceRequests.slice(requestsBeforeNotice)).toEqual([]);
      await expect(evePage.getByText(postRevokeSecret)).toHaveCount(0);

      const archiveRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/channels?conversationId=${encodeURIComponent(liveChannelConvId)}`,
        {
          method: "DELETE",
          headers: {
            cookie: aliceCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.aliceUserId,
            origin: WEB_ORIGIN,
          },
        },
      );
      expect(archiveRes.status).toBe(200);
      await expect(alicePage.getByText("This channel is archived")).toBeVisible(
        {
          timeout: 10_000,
        },
      );
      await expect(alicePage.getByLabel(renamedComposerLabel)).toBeDisabled();

      await signOut(alicePage);
      await expect(alicePage).toHaveURL(`${WEB_ORIGIN}/login`, {
        timeout: 10_000,
      });

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
      await closeContext(eveContext);
      await deleteSupabaseUser(eveUserId);
    }
  });

  test("[control:b09-thread-drain] [control:b09-thread-identity] thread drawer clears stale loadMoreError on send, preserves partial pages on page-2 network throw, and isolates thread-switch identity mid-drain", async ({
    browser,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const channelSlug = `b09-drain-${suffix}`;
    const convId = randomUUID();
    const rootAId = randomUUID();
    const rootBId = randomUUID();
    const rootAToken = `b09rootA${suffix}`;
    const repA1Token = `b09repA1${suffix}`;
    const repA101Token = `b09repA101${suffix}`;
    const repA102Token = `b09repA102${suffix}`;
    const repA103Token = `b09repA103${suffix}`;
    const rootBToken = `b09rootB${suffix}`;
    const repB1Token = `b09repB1${suffix}`;
    const repB101Token = `b09repB101${suffix}`;

    const alicePartRows = await admin<readonly { id: string }[]>`
      select id from public.participants
       where workspace_id = ${fixture.wsAId}::uuid
         and user_id = ${fixture.aliceUserId}::uuid
       limit 1
    `;
    const alicePartId = alicePartRows[0]?.id;
    if (alicePartId === undefined) {
      throw new Error("missing alice participant for B09 drain test");
    }

    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convId}::uuid, ${fixture.wsAId}::uuid, 'public_channel', 204)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
      values (${convId}::uuid, ${fixture.wsAId}::uuid, ${channelSlug}, 'B09 Drain', 'B09 thread drawer drain verification')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${fixture.wsAId}::uuid, ${convId}::uuid, ${alicePartId}::uuid, 'owner')
    `;
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
      values
        (${rootAId}::uuid, ${fixture.wsAId}::uuid, ${convId}::uuid, ${alicePartId}::uuid, 1, ${`b09-root-a-${suffix}`}, ${"a".repeat(64)}, ${JSON.stringify([{ type: "text", text: `Thread A root ${rootAToken}` }])}::text::jsonb),
        (${rootBId}::uuid, ${fixture.wsAId}::uuid, ${convId}::uuid, ${alicePartId}::uuid, 103, ${`b09-root-b-${suffix}`}, ${"b".repeat(64)}, ${JSON.stringify([{ type: "text", text: `Thread B root ${rootBToken}` }])}::text::jsonb)
    `;
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, broadcast_to_channel)
      select
        gen_random_uuid(),
        ${fixture.wsAId}::uuid,
        ${convId}::uuid,
        ${alicePartId}::uuid,
        g + 1,
        ${`b09-rep-a-${suffix}-`} || g::text,
        ${"c".repeat(64)},
        case
          when g = 1 then ${JSON.stringify([{ type: "text", text: `Thread A reply 1 ${repA1Token}` }])}::text::jsonb
          when g = 101 then ${JSON.stringify([{ type: "text", text: `Thread A reply 101 ${repA101Token}` }])}::text::jsonb
          else jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Thread A filler ' || g::text))
        end,
        ${rootAId}::uuid,
        false
      from generate_series(1, 101) as g
    `;
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, broadcast_to_channel)
      select
        gen_random_uuid(),
        ${fixture.wsAId}::uuid,
        ${convId}::uuid,
        ${alicePartId}::uuid,
        103 + g,
        ${`b09-rep-b-${suffix}-`} || g::text,
        ${"d".repeat(64)},
        case
          when g = 1 then ${JSON.stringify([{ type: "text", text: `Thread B reply 1 ${repB1Token}` }])}::text::jsonb
          when g = 101 then ${JSON.stringify([{ type: "text", text: `Thread B reply 101 ${repB101Token}` }])}::text::jsonb
          else jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Thread B filler ' || g::text))
        end,
        ${rootBId}::uuid,
        false
      from generate_series(1, 101) as g
    `;

    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    let allowSimulated503Console = false;
    let allowSimulatedNetworkConsole = false;
    alicePage.on("pageerror", (err) => pageErrors.push(err.message));
    alicePage.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (allowSimulated503Console && text.includes("503")) return;
        if (allowSimulatedNetworkConsole && text.includes("net::ERR_FAILED")) {
          return;
        }
        consoleErrors.push(text);
      }
    });

    try {
      const channelPath = `/w/${fixture.wsASlug}/channels/${channelSlug}`;
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(channelPath)}`,
      );
      await expect(alicePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );

      const rootACard = alicePage.locator(
        `[data-testid="message-item"][data-message-id="${rootAId}"]`,
      );
      const rootBCard = alicePage.locator(
        `[data-testid="message-item"][data-message-id="${rootBId}"]`,
      );
      await expect(rootACard).toBeVisible();
      await expect(rootBCard).toBeVisible();

      await rootACard.getByRole("button", { name: /101 replies/i }).click();
      const drawer = alicePage.getByTestId("thread-drawer");
      await expect(drawer.getByText(repA1Token)).toBeVisible();
      const loadMoreBtn = drawer.getByTestId("load-more-thread-replies");
      await expect(loadMoreBtn).toBeVisible();

      allowSimulated503Console = true;
      await alicePage.route(
        (url) =>
          url.pathname ===
            `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
          url.searchParams.has("afterSequence"),
        async (route) => {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "STORAGE_UNAVAILABLE",
                message: "Simulated 503 for stale banner test.",
              },
            }),
          });
        },
        { times: 1 },
      );
      await loadMoreBtn.click();
      await expect(drawer.getByTestId("thread-load-more-error")).toContainText(
        "Simulated 503 for stale banner test.",
      );
      allowSimulated503Console = false;

      await drawer
        .getByLabel("Reply in thread")
        .fill(`Fresh reply 102 ${repA102Token}`);
      await drawer.getByRole("button", { name: "Send reply" }).click();
      await expect(
        drawer
          .getByTestId("thread-message-body")
          .filter({ hasText: repA102Token }),
      ).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByTestId("thread-load-more-error")).toHaveCount(0);

      allowSimulated503Console = true;
      const refresh503Matcher = (url: URL) =>
        url.pathname === `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
        !url.searchParams.has("afterSequence");
      await alicePage.route(refresh503Matcher, async (route) => {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "STORAGE_UNAVAILABLE",
              message: "Simulated 503 for thread refresh preservation.",
            },
          }),
        });
      });
      try {
        await alicePage
          .locator("main")
          .getByRole("button", { name: "More", exact: true })
          .click();
        await alicePage.getByRole("menuitem", { name: "Refresh" }).click();
        await expect(
          drawer.getByText("Simulated 503 for thread refresh preservation."),
        ).toBeVisible({ timeout: 10_000 });
        await expect(drawer.getByText(repA1Token)).toBeVisible();
        await expect(drawer.getByText(repA102Token)).toBeVisible();
      } finally {
        await alicePage.unroute(refresh503Matcher);
        allowSimulated503Console = false;
      }

      await drawer.getByRole("button", { name: "Close thread" }).click();

      const abortAfterSeqMatcher = (url: URL) =>
        url.pathname === `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
        url.searchParams.has("afterSequence");
      let abortedAfterSeqCount = 0;
      allowSimulatedNetworkConsole = true;
      await alicePage.route(abortAfterSeqMatcher, async (route) => {
        abortedAfterSeqCount += 1;
        await route.abort("failed");
      });

      await alicePage.getByTestId("open-search-button").click();
      await alicePage.getByLabel("Search query").fill(repB101Token);
      await alicePage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      await expect(alicePage.getByTestId("search-hit").first()).toContainText(
        repB101Token,
      );
      await alicePage
        .getByTestId("search-hit")
        .first()
        .getByRole("button", { name: "Open" })
        .click();

      await expect(drawer.getByText(rootBToken)).toBeVisible();
      await expect(drawer.getByText(repB1Token)).toBeVisible();
      await expect(drawer.getByTestId("thread-load-more-error")).toContainText(
        "Network error while loading more replies.",
      );
      await expect(
        drawer.getByText("Network error while loading thread."),
      ).toHaveCount(0);
      await assertZeroAxeViolations(
        alicePage,
        "B09 thread drawer partial load-more network error",
      );
      expect(abortedAfterSeqCount).toBe(1);

      await alicePage.unroute(abortAfterSeqMatcher);
      allowSimulatedNetworkConsole = false;
      await drawer.getByTestId("load-more-thread-replies").click();
      await expect(drawer.getByText(repB101Token)).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByTestId("thread-load-more-error")).toHaveCount(0);
      await drawer.getByRole("button", { name: "Close thread" }).click();

      await rootACard.getByRole("button", { name: /102 replies/i }).click();
      await expect(drawer.getByText(repA1Token)).toBeVisible();
      await expect(
        drawer.getByTestId("load-more-thread-replies"),
      ).toBeVisible();

      let markThreadAPage2Held: (() => void) | undefined;
      const threadAPage2Held = new Promise<void>((resolve) => {
        markThreadAPage2Held = resolve;
      });
      let releaseThreadAPage2: (() => void) | undefined;
      const threadAPage2Gate = new Promise<void>((resolve) => {
        releaseThreadAPage2 = resolve;
      });
      let markThreadAPage2Settled: (() => void) | undefined;
      const threadAPage2Settled = new Promise<void>((resolve) => {
        markThreadAPage2Settled = resolve;
      });
      let threadBPage2Count = 0;

      const switchMatcher = (url: URL) =>
        url.pathname === `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
        url.searchParams.has("afterSequence");
      await alicePage.route(switchMatcher, async (route) => {
        const reqUrl = new URL(route.request().url());
        const rootParam = reqUrl.searchParams.get("threadRootMessageId");
        if (rootParam === rootAId) {
          markThreadAPage2Held?.();
          try {
            await threadAPage2Gate;
            await route.continue().catch(() => undefined);
          } finally {
            markThreadAPage2Settled?.();
          }
          return;
        }
        if (rootParam === rootBId) {
          threadBPage2Count += 1;
        }
        await route.continue();
      });

      await drawer
        .getByLabel("Reply in thread")
        .fill(`Mid-drain reply 103 ${repA103Token}`);
      await drawer.getByRole("button", { name: "Send reply" }).click();
      await threadAPage2Held;

      await rootBCard.getByRole("button", { name: /101 replies/i }).click();
      await expect(drawer.getByText(rootBToken)).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByText(repB1Token)).toBeVisible();
      await expect(
        drawer.getByTestId("load-more-thread-replies"),
      ).toBeVisible();
      await expect(drawer.getByTestId("thread-load-more-error")).toHaveCount(0);
      await expect(drawer.getByText(repA103Token)).toHaveCount(0);
      expect(threadBPage2Count).toBe(0);

      releaseThreadAPage2?.();
      await threadAPage2Settled;
      await expect(drawer.getByText(rootBToken)).toBeVisible();
      await expect(drawer.getByText(repA103Token)).toHaveCount(0);
      await expect(drawer.getByTestId("thread-load-more-error")).toHaveCount(0);
      expect(threadBPage2Count).toBe(0);
      await alicePage.unroute(switchMatcher);

      let markLoadMoreHeld: (() => void) | undefined;
      const loadMoreHeld = new Promise<void>((resolve) => {
        markLoadMoreHeld = resolve;
      });
      let releaseLoadMore: (() => void) | undefined;
      const loadMoreGate = new Promise<void>((resolve) => {
        releaseLoadMore = resolve;
      });
      let markLoadMoreSettled: (() => void) | undefined;
      const loadMoreSettled = new Promise<void>((resolve) => {
        markLoadMoreSettled = resolve;
      });
      let switchedThreadAPage2Count = 0;

      await alicePage.route(switchMatcher, async (route) => {
        const reqUrl = new URL(route.request().url());
        const rootParam = reqUrl.searchParams.get("threadRootMessageId");
        if (rootParam === rootBId) {
          markLoadMoreHeld?.();
          try {
            await loadMoreGate;
            await route.continue().catch(() => undefined);
          } finally {
            markLoadMoreSettled?.();
          }
          return;
        }
        if (rootParam === rootAId) {
          switchedThreadAPage2Count += 1;
        }
        await route.continue();
      });

      await drawer.getByTestId("load-more-thread-replies").click();
      await loadMoreHeld;

      await rootACard.getByRole("button", { name: /103 replies/i }).click();
      await expect(drawer.getByText(rootAToken)).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByText(repA1Token)).toBeVisible();
      await expect(
        drawer.getByTestId("load-more-thread-replies"),
      ).toBeVisible();
      expect(switchedThreadAPage2Count).toBe(0);

      releaseLoadMore?.();
      await loadMoreSettled;
      await alicePage.unroute(switchMatcher);

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
    }
  });

  test("[control:b09-thread-drain-abort] thread drawer keeps drain intent when a concurrent realtime refresh aborts page 1", async ({
    browser,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const channelSlug = `b09-abort-drain-${suffix}`;
    const convId = randomUUID();
    const rootCId = randomUUID();
    const rootCToken = `b09rootC${suffix}`;
    const repC1Token = `b09repC1${suffix}`;
    const repC101Token = `b09repC101${suffix}`;
    const repC102Token = `b09repC102${suffix}`;
    const bobReplyToken = `b09bobC${suffix}`;

    const partRows = await admin<readonly { id: string; user_id: string }[]>`
      select id, user_id from public.participants
       where workspace_id = ${fixture.wsAId}::uuid
         and user_id in (${fixture.aliceUserId}::uuid, ${fixture.bobUserId}::uuid)
    `;
    const alicePartId = partRows.find(
      (row) => row.user_id === fixture.aliceUserId,
    )?.id;
    const bobPartId = partRows.find(
      (row) => row.user_id === fixture.bobUserId,
    )?.id;
    if (alicePartId === undefined || bobPartId === undefined) {
      throw new Error("missing alice or bob participant for B09 abort-drain");
    }

    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convId}::uuid, ${fixture.wsAId}::uuid, 'public_channel', 102)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
      values (${convId}::uuid, ${fixture.wsAId}::uuid, ${channelSlug}, 'B09 Abort Drain', 'Deterministic abort-resilient drain test')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values
        (${fixture.wsAId}::uuid, ${convId}::uuid, ${alicePartId}::uuid, 'owner'),
        (${fixture.wsAId}::uuid, ${convId}::uuid, ${bobPartId}::uuid, 'member')
    `;
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
      values (${rootCId}::uuid, ${fixture.wsAId}::uuid, ${convId}::uuid, ${alicePartId}::uuid, 1, ${`b09-root-c-${suffix}`}, ${"e".repeat(64)}, ${JSON.stringify([{ type: "text", text: `Thread C root ${rootCToken}` }])}::text::jsonb)
    `;
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id, broadcast_to_channel)
      select
        gen_random_uuid(),
        ${fixture.wsAId}::uuid,
        ${convId}::uuid,
        ${alicePartId}::uuid,
        g + 1,
        ${`b09-rep-c-${suffix}-`} || g::text,
        ${"f".repeat(64)},
        case
          when g = 1 then ${JSON.stringify([{ type: "text", text: `Thread C reply 1 ${repC1Token}` }])}::text::jsonb
          when g = 101 then ${JSON.stringify([{ type: "text", text: `Thread C reply 101 ${repC101Token}` }])}::text::jsonb
          else jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Thread C filler ' || g::text))
        end,
        ${rootCId}::uuid,
        false
      from generate_series(1, 101) as g
    `;

    const aliceContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const bobContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const alicePage = await aliceContext.newPage();
    const bobPage = await bobContext.newPage();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    alicePage.on("pageerror", (err) => pageErrors.push(err.message));
    alicePage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    try {
      const channelPath = `/w/${fixture.wsASlug}/channels/${channelSlug}`;
      await signInAs(
        alicePage,
        fixture.aliceEmail,
        fixture.alicePassword,
        `/login?next=${encodeURIComponent(channelPath)}`,
      );
      await signInAs(
        bobPage,
        fixture.bobEmail,
        fixture.bobPassword,
        `/login?next=${encodeURIComponent(channelPath)}`,
      );
      await expect(bobPage).toHaveURL(`${WEB_ORIGIN}${channelPath}`, {
        timeout: 10_000,
      });
      const bobCookies = await bobContext.cookies(WEB_ORIGIN);
      const bobCookieHeader = bobCookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");

      await expect(alicePage.getByTestId("realtime-status")).toHaveAttribute(
        "data-realtime-state",
        "connected",
        { timeout: 10_000 },
      );

      const rootCCard = alicePage.locator(
        `[data-testid="message-item"][data-message-id="${rootCId}"]`,
      );
      await expect(rootCCard).toBeVisible();
      await rootCCard.getByRole("button", { name: /101 replies/i }).click();
      const drawer = alicePage.getByTestId("thread-drawer");
      await expect(drawer.getByText(repC1Token)).toBeVisible();
      await expect(
        drawer.getByTestId("load-more-thread-replies"),
      ).toBeVisible();

      let holdPage1 = true;
      let heldCount = 0;
      const waiters: Array<{
        readonly target: number;
        readonly resolve: () => void;
      }> = [];
      let releaseGate: (() => void) | undefined;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      const waitForHeldCount = (target: number): Promise<void> =>
        heldCount >= target
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              waiters.push({ target, resolve });
            });

      const page1Matcher = (url: URL) =>
        url.pathname === `/api/workspaces/${fixture.wsASlug}/messages/thread` &&
        url.searchParams.get("threadRootMessageId") === rootCId &&
        !url.searchParams.has("afterSequence");

      await alicePage.route(page1Matcher, async (route) => {
        if (holdPage1) {
          heldCount += 1;
          for (let i = waiters.length - 1; i >= 0; i -= 1) {
            const waiter = waiters[i];
            if (waiter !== undefined && heldCount >= waiter.target) {
              waiters.splice(i, 1);
              waiter.resolve();
            }
          }
          await gatePromise;
        }
        await route.continue().catch(() => undefined);
      });

      const sendPostPromise = alicePage.waitForResponse(
        (res) =>
          res.request().method() === "POST" &&
          new URL(res.url()).pathname ===
            `/api/workspaces/${fixture.wsASlug}/messages`,
      );
      await drawer
        .getByLabel("Reply in thread")
        .fill(`Alice tail reply ${repC102Token}`);
      await drawer.getByRole("button", { name: "Send reply" }).click();
      const sendPostRes = await sendPostPromise;
      expect(sendPostRes.status()).toBe(201);

      await waitForHeldCount(1);
      await expect(
        drawer.getByTestId("load-more-thread-replies"),
      ).toBeDisabled();
      const heldBeforeBob = heldCount;

      const bobPostRes = await fetch(
        `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
        {
          method: "POST",
          headers: {
            cookie: bobCookieHeader,
            [EXPECTED_PERSON_ID_HEADER]: fixture.bobUserId,
            origin: WEB_ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: convId,
            idempotencyKey: `b09-bob-abort-${suffix}`,
            threadRootMessageId: rootCId,
            blocks: [
              { type: "text", text: `Bob realtime trigger ${bobReplyToken}` },
            ],
          }),
        },
      );
      expect(bobPostRes.status).toBe(201);

      await waitForHeldCount(heldBeforeBob + 1);
      expect(heldCount).toBeGreaterThanOrEqual(2);
      holdPage1 = false;
      releaseGate?.();
      await alicePage.unroute(page1Matcher);

      await expect(drawer.getByText(repC102Token)).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByText(bobReplyToken)).toBeVisible({
        timeout: 10_000,
      });
      await expect(drawer.getByTestId("thread-load-more-error")).toHaveCount(0);

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await closeContext(aliceContext);
      await closeContext(bobContext);
    }
  });

  test("[control:workspace-e2e-switching-and-rename] Slack-like root entry, last-conversation restore, WorkspaceMenu, SidebarRail, QuickSwitcher, 390x844 More page, blocked names, and owner rename", async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const memberContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const suffix = randomUUID().slice(0, 8);
    const email = `ws-owner-${suffix}@nech.test`;
    const password = `WsOwnerPass!${suffix}`;
    const memberEmail = `ws-member-${suffix}@nech.test`;
    const memberPassword = `WsMemberPass!${suffix}`;
    const [ownerId, memberId] = await Promise.all([
      createSupabaseUser(email, password),
      createSupabaseUser(memberEmail, memberPassword),
    ]);
    createdUserIds.push(ownerId, memberId);

    const makeTestSlug = `make-test-${suffix}`;
    const alexSlug = `alex-${suffix}`;
    const opsLabSlug = `ops-lab-${suffix}`;

    try {
      await signInAs(ownerPage, email, password);
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/onboarding`);
      await ownerPage.waitForLoadState("load");
      await expect(
        ownerPage.getByRole("heading", { name: "No active workspaces yet" }),
      ).toBeVisible();

      await ownerPage.getByLabel("Workspace name").fill("Slack");
      await ownerPage.getByLabel("Workspace URL slug").fill("slack");
      await expect(
        ownerPage.getByRole("button", { name: "Create workspace" }),
      ).toBeEnabled();
      await ownerPage.getByRole("button", { name: "Create workspace" }).click();
      await expect(
        ownerPage.getByText(/Could not create workspace/i),
      ).toBeVisible();

      await ownerPage.getByLabel("Workspace name").fill("Make Test");
      await ownerPage.getByLabel("Workspace URL slug").fill(makeTestSlug);
      await expect(
        ownerPage.getByText(`app.nech.ai/w/${makeTestSlug}`),
      ).toBeVisible();
      await ownerPage.getByRole("button", { name: "Create workspace" }).click();
      await expect(ownerPage).toHaveURL(
        `${WEB_ORIGIN}/w/${makeTestSlug}/channels/general`,
      );
      await expect(
        ownerPage.getByTestId("workspace-menu-trigger"),
      ).toContainText(`app.nech.ai/w/${makeTestSlug}`);

      const [ws1Row] = await admin<{ id: string }[]>`
        select id::text as id from public.workspaces where slug = ${makeTestSlug} limit 1`;
      if (ws1Row !== undefined) createdWorkspaceIds.push(ws1Row.id);

      await expect(ownerPage.getByTestId("realtime-status")).toHaveText("Live");
      await ownerPage.getByRole("button", { name: "Create channel" }).click();
      await ownerPage.getByLabel("Channel name").fill("Operations");
      await ownerPage.getByLabel("Channel slug").fill("ops");
      await ownerPage
        .getByRole("button", { name: "Create channel" })
        .last()
        .click();
      await expect(ownerPage).toHaveURL(
        `${WEB_ORIGIN}/w/${makeTestSlug}/channels/ops`,
      );

      await ownerPage.getByTestId("workspace-menu-trigger").click();
      await ownerPage.getByTestId("workspace-menu-create").click();
      await ownerPage.locator("#menu-ws-header-name").fill("Ops Lab");
      await ownerPage.locator("#menu-ws-header-slug").fill(opsLabSlug);
      await ownerPage
        .locator('form:has(#menu-ws-header-slug) button[type="submit"]')
        .click();
      await expect(ownerPage).toHaveURL(
        `${WEB_ORIGIN}/w/${opsLabSlug}/channels/general`,
      );
      const [ws2Row] = await admin<{ id: string }[]>`
        select id::text as id from public.workspaces where slug = ${opsLabSlug} limit 1`;
      if (ws2Row !== undefined) createdWorkspaceIds.push(ws2Row.id);

      await ownerPage.getByTestId("workspace-menu-trigger").click();
      await ownerPage
        .getByTestId(`workspace-switch-item-${makeTestSlug}`)
        .click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${makeTestSlug}`);

      await ownerPage.goto("/");
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${makeTestSlug}`);

      await ownerPage.getByTestId("sidebar-minimize-button").click();
      await ownerPage.getByTestId("rail-workspace-menu-trigger").click();
      await ownerPage
        .getByTestId(`workspace-switch-item-${opsLabSlug}`)
        .click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${opsLabSlug}`);
      await ownerPage.getByTestId("sidebar-expand-button").click();

      await ownerPage.getByRole("button", { name: /Quick switch/i }).click();
      await ownerPage
        .getByRole("dialog")
        .locator(`[data-key="workspace:${ws1Row?.id ?? ""}"]`)
        .click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${makeTestSlug}`);

      await ownerPage.setViewportSize({ width: 390, height: 844 });
      const more = moreTab(ownerPage);
      await expect(more).toHaveAccessibleName(/^More pages, \S/u);
      await expect(more).toHaveText(/^\S{1,2}More pages, /u);
      await more.click();
      await expect(
        morePage(ownerPage).getByRole("button", {
          name: /^Workspace Make Test/u,
        }),
      ).toBeVisible();
      await assertZeroSevereAxeViolations(ownerPage, "More 390x844");
      const overflowPx = await ownerPage.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(0);
      await tab(ownerPage, "Home").click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${makeTestSlug}`);
      await ownerPage.setViewportSize({ width: 1280, height: 800 });

      await ownerPage.getByTestId("workspace-menu-trigger").click();
      await ownerPage.getByTestId("workspace-menu-rename").click();
      const renameDialog = ownerPage.getByTestId("rename-workspace-dialog");
      await expect(renameDialog).toBeVisible();
      await renameDialog.getByLabel("Workspace URL slug").fill("slack");
      await renameDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(
        renameDialog.getByText(/reserved|not allowed|cannot use/i),
      ).toBeVisible();

      await renameDialog.getByLabel("Workspace name").fill("Alex");
      await renameDialog.getByLabel("Workspace URL slug").fill(alexSlug);
      await expect(
        renameDialog.getByText(`app.nech.ai/w/${alexSlug}`),
      ).toBeVisible();
      await renameDialog.getByRole("button", { name: "Save changes" }).click();
      await ownerPage
        .getByRole("button", { name: "Open the new address" })
        .click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${alexSlug}`);
      await expect(
        ownerPage.getByTestId("workspace-menu-trigger"),
      ).toContainText("Alex");
      await expect(
        ownerPage.getByTestId("workspace-menu-trigger"),
      ).toContainText(`app.nech.ai/w/${alexSlug}`);

      const oldSlugRes = await ownerPage.goto(`/w/${makeTestSlug}`);
      expect(oldSlugRes?.status()).toBe(404);
      await expect(
        ownerPage.getByRole("link", { name: "Return to your workspaces" }),
      ).toHaveAttribute("href", "/");
      await ownerPage
        .getByRole("link", { name: "Return to your workspaces" })
        .click();
      await expect(ownerPage).toHaveURL(`${WEB_ORIGIN}/w/${alexSlug}`);

      if (ws1Row !== undefined) {
        await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
          values (${randomUUID()}::uuid, ${ws1Row.id}::uuid, 'human', 'member', ${memberId}::uuid, 'Member Viewer')`;
        const [genConv] = await admin<{ id: string }[]>`
          select conversation_id::text as id from public.channels where workspace_id = ${ws1Row.id}::uuid and slug = 'general' limit 1`;
        if (genConv !== undefined) {
          const [memberPart] = await admin<{ id: string }[]>`
            select id::text as id from public.participants where workspace_id = ${ws1Row.id}::uuid and user_id = ${memberId}::uuid limit 1`;
          if (memberPart !== undefined) {
            await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
              values (${ws1Row.id}::uuid, ${genConv.id}::uuid, ${memberPart.id}::uuid, 'member', 'authorised', 0)`;
          }
        }
      }

      await signInAs(memberPage, memberEmail, memberPassword);
      await expect(memberPage).toHaveURL(`${WEB_ORIGIN}/w/${alexSlug}`);
      await memberPage.getByTestId("workspace-menu-trigger").click();
      await expect(memberPage.getByTestId("workspace-menu-rename")).toHaveCount(
        0,
      );
    } finally {
      await closeContext(ownerContext);
      await closeContext(memberContext);
    }
  });

  test("[control:workspace-e2e-slug-reuse-isolation] stale tab cannot write across immediate slug reuse because BFF enforces expectedWorkspaceId", async ({
    browser,
  }) => {
    const context = await browser.newContext({ baseURL: WEB_ORIGIN });
    const tab1 = await context.newPage();
    const tab2 = await context.newPage();
    const suffix = randomUUID().slice(0, 8);
    const email = `ws-reuse-${suffix}@nech.test`;
    const password = `WsReusePass!${suffix}`;
    const userId = await createSupabaseUser(email, password);
    createdUserIds.push(userId);

    const sharedSlug = `reuse-${suffix}`;
    const movedSlug = `moved-${suffix}`;
    const staleBody = `STALE_CROSS_TENANT_BLOCKED_${suffix}`;

    try {
      await signInAs(tab1, email, password);
      await expect(tab1).toHaveURL(`${WEB_ORIGIN}/onboarding`);
      await tab1.waitForLoadState("load");
      await tab1.getByLabel("Workspace name").fill("First Tenant");
      await tab1.getByLabel("Workspace URL slug").fill(sharedSlug);
      await tab1.getByRole("button", { name: "Create workspace" }).click();
      await expect(tab1).toHaveURL(
        `${WEB_ORIGIN}/w/${sharedSlug}/channels/general`,
      );
      const [ws1] = await admin<{ id: string }[]>`
        select id::text as id from public.workspaces where slug = ${sharedSlug} limit 1`;
      expect(ws1).toBeDefined();
      if (ws1 !== undefined) createdWorkspaceIds.push(ws1.id);

      await tab2.goto(`/w/${sharedSlug}/channels/general`);
      await expect(tab2.getByTestId("workspace-menu-trigger")).toBeVisible();
      await tab2.getByTestId("workspace-menu-trigger").click();
      await tab2.getByTestId("workspace-menu-rename").click();
      const renameDialog = tab2.getByTestId("rename-workspace-dialog");
      await renameDialog.getByLabel("Workspace URL slug").fill(movedSlug);
      await renameDialog.getByRole("button", { name: "Save changes" }).click();
      await tab2.getByRole("button", { name: "Open the new address" }).click();
      await expect(tab2).toHaveURL(
        `${WEB_ORIGIN}/w/${movedSlug}/channels/general`,
      );

      await tab2.goto("/onboarding");
      await tab2.getByLabel("Workspace name").fill("Second Tenant");
      await tab2.getByLabel("Workspace URL slug").fill(sharedSlug);
      await tab2.getByRole("button", { name: "Create workspace" }).click();
      await expect(tab2).toHaveURL(
        `${WEB_ORIGIN}/w/${sharedSlug}/channels/general`,
      );
      const [ws2] = await admin<{ id: string }[]>`
        select id::text as id from public.workspaces where slug = ${sharedSlug} limit 1`;
      expect(ws2).toBeDefined();
      if (ws2 !== undefined) {
        createdWorkspaceIds.push(ws2.id);
        expect(ws2.id).not.toBe(ws1?.id);
      }

      const staleResponsePromise = tab1.waitForResponse(
        (res) =>
          res.request().method() === "POST" &&
          new URL(res.url()).pathname ===
            `/api/workspaces/${sharedSlug}/messages`,
      );
      await tab1.getByLabel("Message #general").fill(staleBody);
      await tab1.getByRole("button", { name: "Send message" }).click();
      const staleResponse = await staleResponsePromise;
      expect(staleResponse.status()).toBe(409);
      await tab1.getByRole("button", { name: "Open the new address" }).click();
      await expect(tab1).toHaveURL(
        `${WEB_ORIGIN}/w/${movedSlug}/channels/general`,
      );
      await expect(tab1.getByTestId("unsent-message")).toContainText(staleBody);

      if (ws2 !== undefined) {
        const ws2Messages = await admin<{ id: string }[]>`
          select id::text as id from public.messages where workspace_id = ${ws2.id}::uuid`;
        expect(ws2Messages).toHaveLength(0);
      }
    } finally {
      await closeContext(context);
    }
  });
});
