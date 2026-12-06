import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const SUPABASE_URL =
  process.env.NECH_E2E_SUPABASE_URL ?? "http://127.0.0.1:55321";
const SERVICE_ROLE_KEY = process.env.NECH_E2E_SUPABASE_SERVICE_ROLE_KEY ?? "";
const ADMIN_DB_URL =
  process.env.NECH_E2E_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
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
  readonly wsAId: string;
  readonly wsASlug: string;
  readonly wsAName: string;
  readonly wsBId: string;
  readonly wsBSlug: string;
  readonly wsBName: string;
  readonly wsRevokedId: string;
  readonly wsRevokedSlug: string;
  readonly convGeneralId: string;
  readonly convEngId: string;
  readonly convBId: string;
  readonly secretSentinelB: string;
}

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
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
    }),
  });
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.id !== "string") {
    throw new Error(
      `failed to create test user ${email}: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body.id;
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

test.describe("B04/S1 Next.js 16 web shell E2E, security, retry, and axe baseline", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];
  let fixture: SeededFixture;

  test.beforeAll(async () => {
    if (SERVICE_ROLE_KEY.trim() === "") {
      throw new Error("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY is required");
    }
    const suffix = randomUUID().slice(0, 8);
    const aliceEmail = `alice-${suffix}@nech.test`;
    const alicePassword = `AlicePass!${suffix}`;
    const bobEmail = `bob-${suffix}@nech.test`;
    const bobPassword = `BobPass!${suffix}`;
    const charlieEmail = `charlie-${suffix}@nech.test`;
    const charliePassword = `CharliePass!${suffix}`;

    const [aliceUserId, bobUserId, charlieUserId] = await Promise.all([
      createSupabaseUser(aliceEmail, alicePassword),
      createSupabaseUser(bobEmail, bobPassword),
      createSupabaseUser(charlieEmail, charliePassword),
    ]);
    createdUserIds.push(aliceUserId, bobUserId, charlieUserId);

    const wsAId = randomUUID();
    const wsBId = randomUUID();
    const wsRevokedId = randomUUID();
    const wsASlug = `acme-${suffix}`;
    const wsBSlug = `beta-${suffix}`;
    const wsRevokedSlug = `revoked-${suffix}`;
    const wsAName = "Acme Alpha Workspace";
    const wsBName = "Beta Secret Vault";
    const secretSentinelB = `BETA_SECRET_SENTINEL_${suffix}`;

    const partAliceA = randomUUID();
    const partAgentA = randomUUID();
    const partAliceRevoked = randomUUID();
    const partBobB = randomUUID();
    const convGeneralId = randomUUID();
    const convEngId = randomUUID();
    const convBId = randomUUID();

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${wsASlug}, ${wsAName}),
      (${wsBId}::uuid, ${wsBSlug}, ${wsBName}),
      (${wsRevokedId}::uuid, ${wsRevokedSlug}, 'Revoked Workspace')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, revoked_at) values
      (${partAliceA}::uuid, ${wsAId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Rivera', null),
      (${partAgentA}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Claude Engineer', null),
      (${partAliceRevoked}::uuid, ${wsRevokedId}::uuid, 'human', 'member', ${aliceUserId}::uuid, 'Alice Revoked', now()),
      (${partBobB}::uuid, ${wsBId}::uuid, 'human', 'owner', ${bobUserId}::uuid, 'Bob Vance', null)`;

    await admin`insert into public.conversations (id, workspace_id, kind, last_sequence) values
      (${convGeneralId}::uuid, ${wsAId}::uuid, 'public_channel', 2),
      (${convEngId}::uuid, ${wsAId}::uuid, 'public_channel', 1),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel', 1)`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Workspace-wide announcements and daily coordination'),
      (${convEngId}::uuid, ${wsAId}::uuid, 'engineering', 'Engineering', 'Architecture reviews, incidents, and release readiness'),
      (${convBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Confidential workspace B channel')`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convGeneralId}::uuid, ${partAliceA}::uuid, 'owner'),
      (${wsAId}::uuid, ${convGeneralId}::uuid, ${partAgentA}::uuid, 'member'),
      (${wsAId}::uuid, ${convEngId}::uuid, ${partAliceA}::uuid, 'owner'),
      (${wsAId}::uuid, ${convEngId}::uuid, ${partAgentA}::uuid, 'member'),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBobB}::uuid, 'owner')`;

    await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convGeneralId}::uuid, ${partAliceA}::uuid, 1, ${`seed-g1-${suffix}`}, 'h1', '[{"type":"text","text":"Welcome to Acme Alpha. All channels run under PostgreSQL RLS."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convGeneralId}::uuid, ${partAgentA}::uuid, 2, ${`seed-g2-${suffix}`}, 'h2', '[{"type":"text","text":"Connected over MCP and ready to review the M1 release checklist."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsAId}::uuid, ${convEngId}::uuid, ${partAgentA}::uuid, 1, ${`seed-e1-${suffix}`}, 'h3', '[{"type":"text","text":"Playwright baseline and ui-sdk-test AST gate are queued for verification."}]'::jsonb),
      (${randomUUID()}::uuid, ${wsBId}::uuid, ${convBId}::uuid, ${partBobB}::uuid, 1, ${`seed-b1-${suffix}`}, 'h4', ${JSON.stringify([{ type: "text", text: secretSentinelB }])}::jsonb)`;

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
      wsAId,
      wsASlug,
      wsAName,
      wsBId,
      wsBSlug,
      wsBName,
      wsRevokedId,
      wsRevokedSlug,
      convGeneralId,
      convEngId,
      convBId,
      secretSentinelB,
    };
  });

  test.afterAll(async () => {
    for (const userId of createdUserIds) {
      await deleteSupabaseUser(userId);
    }
    if (fixture !== undefined) {
      await admin`delete from public.audit_events where workspace_id in (${fixture.wsAId}::uuid, ${fixture.wsBId}::uuid, ${fixture.wsRevokedId}::uuid)`.catch(
        () => undefined,
      );
      await admin`delete from public.workspaces where id in (${fixture.wsAId}::uuid, ${fixture.wsBId}::uuid, ${fixture.wsRevokedId}::uuid)`.catch(
        () => undefined,
      );
    }
    await admin.end({ timeout: 5 });
  });

  test("[control:web-auth-proxy-redirect] [control:web-auth-payload] unauthenticated page, RSC, prefetch, and API calls deny with no-store, 0 leaks, and canonical safe return URLs", async () => {
    const protectedPaths = [
      "/onboarding",
      `/w/${fixture.wsASlug}`,
      `/w/${fixture.wsASlug}?channel=engineering`,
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
    expect(unauthPost.headers.get("cache-control") ?? "").toContain("no-store");
    const [unauthRows] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where blocks::text like ${`%${unauthMsgText}%`}`;
    expect(unauthRows?.count).toBe("0");
  });

  test("[control:web-send-roundtrip] [control:web-a11y-e2e] authenticated persona signs in, switches channels via nuqs, commits 1 message surviving reload, passes axe-core, and clears state on sign-out", async ({
    page,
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
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();
    await expect(page.getByText("Welcome to Acme Alpha")).toBeVisible();
    await assertZeroSevereAxeViolations(page, "/w/[slug] #general");
    await maybeCaptureScreenshot(page, "02-workspace-general-desktop.png");

    const htmlSnapshot = await page.content();
    expect(htmlSnapshot).not.toContain("eyJhbGciOiJ");
    expect(htmlSnapshot).not.toContain(fixture.secretSentinelB);
    const documentCookie = await page.evaluate(() => document.cookie);
    expect(documentCookie).not.toContain("sb-");
    expect(documentCookie).not.toContain("eyJhbGciOiJ");

    await page.getByRole("button", { name: /engineering/i }).click();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}?channel=engineering`,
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
    await expect(page.getByText(uniqueMessage)).toBeVisible();

    const authWorkspaceRes = await page.goto(
      `/w/${fixture.wsASlug}?channel=engineering`,
    );
    expect(authWorkspaceRes?.headers()["cache-control"] ?? "").toContain(
      "no-store",
    );
    await expect(page.getByText(uniqueMessage)).toBeVisible();
    await maybeCaptureScreenshot(page, "03-workspace-engineering-desktop.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await maybeCaptureScreenshot(page, "04-workspace-mobile.png");
    await page.setViewportSize({ width: 1280, height: 800 });

    const [dbCount] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where workspace_id = ${fixture.wsAId}::uuid
        and conversation_id = ${fixture.convEngId}::uuid
        and blocks::text like ${`%${uniqueMessage}%`}`;
    expect(dbCount?.count).toBe("1");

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

    await page.goto(`/w/${fixture.wsASlug}?channel=engineering`);
    await expect(page.getByText(uniqueMessage)).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(`${WEB_ORIGIN}/login`);

    await page.goBack();
    await expect(page).toHaveURL(/\/login/);
    const afterBackHtml = await page.content();
    expect(afterBackHtml).not.toContain(uniqueMessage);
    expect(afterBackHtml).not.toContain(fixture.wsAName);

    await page.goto(`/w/${fixture.wsASlug}`);
    await expect(page).toHaveURL(
      new RegExp(`/login\\?next=%2Fw%2F${fixture.wsASlug}`),
    );
    expect(await page.content()).not.toContain(uniqueMessage);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("[control:web-send-retry] failed message retry preserves original conversationId and idempotencyKey even after switching channels", async ({
    page,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}?channel=general`)}`,
    );
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();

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
    await expect(page.getByText("Message to #general not sent")).toBeVisible();
    await expect(page.getByLabel("Message #general")).toBeDisabled();

    await page.getByRole("button", { name: /engineering/i }).click();
    await expect(
      page.getByRole("heading", { name: "#engineering" }),
    ).toBeVisible();
    await expect(page.getByLabel("Message #engineering")).toBeDisabled();

    await page.getByRole("button", { name: "Retry send to #general" }).click();
    await expect(
      page.getByText("Message to #general not sent"),
    ).not.toBeVisible();

    await page.getByRole("button", { name: /general/i }).click();
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();
    await expect(page.getByText(retryText)).toBeVisible();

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
    await expect(page.getByText("Message to #general not sent")).toBeVisible();

    await page.getByRole("button", { name: "Retry send to #general" }).click();
    await expect(
      page.getByText("Message to #general not sent"),
    ).not.toBeVisible();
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

  test("[control:web-tenant-isolation] [control:web-slug-privacy] enforces same-origin writes, ignores forged headers, hides foreign/revoked/unused slugs identically, and keeps unsafe next URLs local", async ({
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

    const foreignOriginRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: fixture.convGeneralId,
          idempotencyKey: `csrf-${randomUUID()}`,
          blocks: [{ type: "text", text: "CSRF attempt must not commit" }],
        }),
      },
    );
    expect(foreignOriginRes.status).toBe(403);

    const missingOriginRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/messages`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId: fixture.convGeneralId,
          idempotencyKey: `csrf-missing-${randomUUID()}`,
          blocks: [{ type: "text", text: "Missing origin must not commit" }],
        }),
      },
    );
    expect(missingOriginRes.status).toBe(403);

    const forgedHeaderRes = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsBSlug}/messages`,
      {
        method: "POST",
        headers: {
          cookie: cookieHeader,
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

    const [csrfRows] = await admin<{ count: string }[]>`
      select count(*)::text as count
      from public.messages
      where blocks::text like '%must not commit%'
         or blocks::text like '%Cross-tenant attempt%'`;
    expect(csrfRows?.count).toBe("0");

    const foreignSlugApi = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsBSlug}/shell`,
      { headers: { cookie: cookieHeader } },
    );
    const revokedSlugApi = await fetch(
      `${WEB_ORIGIN}/api/workspaces/${fixture.wsRevokedSlug}/shell`,
      { headers: { cookie: cookieHeader } },
    );
    const unusedSlugApi = await fetch(
      `${WEB_ORIGIN}/api/workspaces/never-created-slug-999/shell`,
      { headers: { cookie: cookieHeader } },
    );
    expect(foreignSlugApi.status).toBe(404);
    expect(revokedSlugApi.status).toBe(404);
    expect(unusedSlugApi.status).toBe(404);
    const foreignApiText = await foreignSlugApi.text();
    const revokedApiText = await revokedSlugApi.text();
    const unusedApiText = await unusedSlugApi.text();
    expect(foreignApiText).toBe(unusedApiText);
    expect(revokedApiText).toBe(unusedApiText);
    expect(foreignApiText).not.toContain(fixture.wsBName);
    expect(foreignApiText).not.toContain(fixture.secretSentinelB);

    const foreignPageRes = await page.goto(`/w/${fixture.wsBSlug}`);
    expect(foreignPageRes?.status()).toBe(404);
    const foreignPageText = await page.locator("main").innerText();
    const revokedPageRes = await page.goto(`/w/${fixture.wsRevokedSlug}`);
    expect(revokedPageRes?.status()).toBe(404);
    const revokedPageText = await page.locator("main").innerText();
    const unusedPageRes = await page.goto("/w/never-created-slug-999");
    expect(unusedPageRes?.status()).toBe(404);
    const unusedPageText = await page.locator("main").innerText();
    expect(foreignPageText).toBe(unusedPageText);
    expect(revokedPageText).toBe(unusedPageText);
    expect(foreignPageText).not.toContain(fixture.wsBName);
  });

  test("zero-workspace human sees onboarding empty state with 0 axe violations", async ({
    page,
  }) => {
    await signInAs(page, fixture.charlieEmail, fixture.charliePassword);
    await expect(page).toHaveURL(`${WEB_ORIGIN}/onboarding`);
    await expect(
      page.getByRole("heading", { name: "No active workspaces yet" }),
    ).toBeVisible();
    await assertZeroSevereAxeViolations(page, "/onboarding empty");
    await maybeCaptureScreenshot(page, "06-onboarding-empty-desktop.png");
  });

  test("[control:web-session-lifecycle] denies revoked browser sessions immediately, blocks cross-origin logout, and routes new signups to empty onboarding", async ({
    page,
    context,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}`)}`,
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
        const refreshedRes = await fetch(`${WEB_ORIGIN}/w/${fixture.wsASlug}`, {
          redirect: "manual",
          headers: {
            cookie: `${baseCookieName}=${tamperedValue}`,
          },
        });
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

    await admin`delete from auth.sessions where user_id = ${fixture.aliceUserId}::uuid`;

    const revokedPageRes = await fetch(`${WEB_ORIGIN}/w/${fixture.wsASlug}`, {
      redirect: "manual",
      headers: { cookie: cookieHeader },
    });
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

    const [createdRow] = await admin<{ id: string }[]>`
      select id::text as id
      from auth.users
      where email = ${signupEmail}
      limit 1`;
    if (createdRow !== undefined) {
      createdUserIds.push(createdRow.id);
    }
  });

  test("normalizes stale channel bookmark fallback so URL and composer stay synchronized", async ({
    page,
  }) => {
    await signInAs(
      page,
      fixture.aliceEmail,
      fixture.alicePassword,
      `/login?next=${encodeURIComponent(`/w/${fixture.wsASlug}?channel=stale-bookmark-404`)}`,
    );
    await expect(page.getByRole("heading", { name: "#general" })).toBeVisible();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}?channel=general`,
    );
    const composer = page.getByLabel("Message #general");
    await expect(composer).toBeEnabled();

    const fallbackMsg = `Fallback channel send ${randomUUID().slice(0, 8)}`;
    await composer.fill(fallbackMsg);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(fallbackMsg)).toBeVisible();

    await page.route(
      `**/api/workspaces/${fixture.wsASlug}/shell?channel=engineering`,
      async (route) => {
        const fallbackRes = await route.fetch({
          url: `${WEB_ORIGIN}/api/workspaces/${fixture.wsASlug}/shell?channel=stale-client-404`,
        });
        await route.fulfill({ response: fallbackRes });
      },
    );
    await page.getByRole("button", { name: /engineering/i }).click();
    await expect(page).toHaveURL(
      `${WEB_ORIGIN}/w/${fixture.wsASlug}?channel=general`,
    );
    await expect(page.getByLabel("Message #general")).toBeEnabled();
  });
});
