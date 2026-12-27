import { CONNECT_TOKEN_PATTERN } from "../../src/lib/connect-route";
import {
  parseCreatedInvitation,
  parseRedemption,
} from "../../src/lib/contacts-model";
import { READY_AFTER_MS } from "../../src/lib/decision-guard";
import { EXPECTED_PERSON_ID_HEADER } from "../../src/lib/tab-person";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function createSupabaseUser(
  email: string,
  password: string,
): Promise<string> {
  const response = await fetch(
    `${stackSetting("NECH_E2E_SUPABASE_URL")}/auth/v1/admin/users`,
    {
      method: "POST",
      headers: {
        apikey: stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY"),
        authorization: `Bearer ${stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email, password, email_confirm: true }),
    },
  );
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.id !== "string") {
    throw new Error(
      `failed to create user ${email}: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body.id;
}

export async function signInPasswordToken(
  email: string,
  password: string,
): Promise<string> {
  const response = await fetch(
    `${stackSetting("NECH_E2E_SUPABASE_URL")}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY"),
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

export async function deleteSupabaseUser(userId: string): Promise<void> {
  const response = await fetch(
    `${stackSetting("NECH_E2E_SUPABASE_URL")}/auth/v1/admin/users/${userId}`,
    {
      method: "DELETE",
      headers: {
        apikey: stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY"),
        authorization: `Bearer ${stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY")}`,
      },
    },
  );
  if (!response.ok)
    throw new Error("Test user cleanup failed with " + response.status);
}

async function waitForEndOfMotion(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          ({ effect, playState }) =>
            playState === "running" &&
            Number.isFinite(effect?.getComputedTiming().endTime),
        )
        .map(({ finished }) => finished),
    );
  });
}

export async function assertZeroAxeViolations(
  page: Page,
  label: string,
): Promise<void> {
  await expect(page).toHaveTitle(/\S/);
  await waitForEndOfMotion(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations,
    `axe-core violations on ${label}: ${JSON.stringify(results.violations, null, 2)}`,
  ).toEqual([]);
}

import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import postgres from "postgres";
import { test as base } from "@playwright/test";
export const webOrigin = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const apiOrigin = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
export function field(value: unknown, key = "id") {
  if (!isRecord(value) || typeof value[key] !== "string")
    throw new Error("Expected " + key);
  return value[key];
}
export async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
export const PLACE_IS_STEADY_MS = 900;
export async function press(button: Locator): Promise<void> {
  await expect(button).toBeEnabled();
  await button.scrollIntoViewIfNeeded();
  await button.page().waitForTimeout(PLACE_IS_STEADY_MS);
  await button.click();
}
export async function holdLateClickGuard(page: Page): Promise<void> {
  await page.addInitScript((guardMs) => {
    const start = window.setTimeout.bind(window);
    const hold = (run: () => void, ms?: number) =>
      start(run, ms === guardMs ? guardMs * 1_000 : ms);
    Object.assign(window, { setTimeout: hold });
  }, READY_AFTER_MS);
}
export const WAITS_AFTER_CLOSE_MS = [0, 20, 50, 100, 250] as const;
export async function pressSoonAfter(
  first: Locator,
  second: Locator,
  waitMs: number,
): Promise<void> {
  const next = await second.elementHandle();
  await first.evaluate(
    async (element, { other, wait }) => {
      if (element instanceof HTMLElement) element.click();
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      if (other instanceof HTMLElement) other.click();
    },
    { other: next, wait: waitMs },
  );
}
export async function holdPageData(page: Page, path: string) {
  const asked = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<void>();
  await page.route(
    ({ pathname, searchParams }) =>
      pathname === path && searchParams.has("_rsc"),
    async (route) => {
      const headers = route.request().headers();
      if (
        headers["next-router-prefetch"] !== undefined ||
        headers["next-router-segment-prefetch"] !== undefined
      ) {
        await route.continue();
        return;
      }
      asked.resolve();
      await goOn.promise;
      try {
        await route.fulfill({ response: await route.fetch() });
      } finally {
        arrived.resolve();
      }
    },
  );
  return {
    asked: asked.promise,
    letGo: async () => {
      goOn.resolve();
      await arrived.promise;
      await page.waitForTimeout(PLACE_IS_STEADY_MS);
    },
  };
}

export async function openWorkspacePage(
  page: Page,
  destination: string,
  name: string,
) {
  await page.getByRole("link", { name: destination, exact: true }).click();
  await page
    .getByRole("navigation", { name: destination + " pages" })
    .getByRole("link", { name, exact: true })
    .click();
  await expect(
    page
      .getByRole("navigation", { name: destination + " pages" })
      .getByRole("link", { name, exact: true }),
  ).toHaveAttribute("aria-current", "page");
}
export async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
}
export const waitUntilReady = (control: Locator) =>
  expect(async () => {
    const isReady = await control.evaluate((node) =>
      Object.keys(node).some((key) => key.startsWith("__reactFiber")),
    );
    expect(isReady).toBe(true);
  }).toPass();
export async function signOut(page: Page) {
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
}
export async function leaveBeforeSessionEnds(page: Page) {
  await page.goto("about:blank");
}
export function randomClientAddress(): string {
  return `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
}
export async function redeemInvitation(url: string, displayName: string) {
  const token = new URL(url).pathname.split("/")[2];
  if (token === undefined || CONNECT_TOKEN_PATTERN.test(token) === false)
    throw new Error("Invalid invitation link");
  expect(url === webOrigin + "/connect/" + token).toBe(true);
  const response = await fetch(apiOrigin + "/v1/connect/" + token + "/redeem", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": randomClientAddress(),
    },
    body: JSON.stringify({
      displayName,
      externalIdentifier: randomUUID(),
      idempotencyKey: randomUUID(),
    }),
  });
  expect(response.status).toBe(201);
  const receipt = parseRedemption(await response.json());
  if (receipt?.status !== "redeemed") throw new Error("Expected a new contact");
  return receipt.contact;
}

async function createWorkspace(
  sql: ReturnType<typeof postgres>,
  users: string[],
) {
  const id = randomUUID(),
    slug = "board-" + id.slice(0, 8),
    general = randomUUID(),
    vault = randomUUID(),
    bot = randomUUID();
  async function person(name: string) {
    const email = name + "-" + randomUUID() + "@nech.test",
      password = "Login!" + randomUUID();
    const user = await createSupabaseUser(email, password);
    users.push(user);
    const token = await signInPasswordToken(email, password);
    async function api(path: string, body?: object) {
      const res = await fetch(apiOrigin + "/v1/" + path, {
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
          "x-nech-workspace-id": id,
        },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      const data: unknown = await res.json();
      if (!res.ok || !isRecord(data))
        throw new Error(path + " " + res.status + " " + JSON.stringify(data));
      return data;
    }
    const write = (path: string, body: object) =>
      api(path, { ...body, idempotencyKey: randomUUID() });
    async function message(
      text: string,
      conversationId: string = general,
      threadRootMessageId?: string,
    ) {
      return field(
        await write("messages", {
          conversationId,
          blocks: [{ type: "text", text }],
          threadRootMessageId,
        }),
      );
    }
    async function login(page: Page, suffix = "channels/general") {
      const path = "/w/" + slug + "/" + suffix;
      await page.goto(webOrigin + "/login?next=" + encodeURIComponent(path));
      const signIn = page.getByRole("button", { name: "Sign in" });
      await waitUntilReady(signIn);
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(password);
      await signIn.click();
      await page.waitForURL((url) => url.pathname === path.split("?")[0]);
      await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    }
    return {
      id: randomUUID(),
      email,
      password,
      user,
      api,
      write,
      message,
      login,
    };
  }
  const alice = await person("alice"),
    bob = await person("bob");
  await sql`insert into public.workspaces(id,slug,name) values (${id},${slug},'Board')`;
  await sql`insert into public.participants(id,workspace_id,kind,role,user_id,display_name,handle) values
 (${alice.id},${id},'human','owner',${alice.user},'Alice Owner','alice'),
 (${bob.id},${id},'human','member',${bob.user},'Bob Member','bob'),
 (${bot},${id},'agent','member',null,'Alpha Bot','alpha-bot')`;
  await sql`insert into public.conversations(id,workspace_id,kind) values (${general},${id},'public_channel'), (${vault},${id},'private_channel')`;
  await sql`insert into public.channels(conversation_id,workspace_id,slug,name) values (${general},${id},'general','General'),(${vault},${id},'vault','Vault')`;
  await sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values
 (${id},${general},${alice.id},'owner'), (${id},${general},${bob.id},'member'), (${id},${general},${bot},'member'), (${id},${vault},${alice.id},'owner')`;
  const base = "/api/workspaces/" + slug + "/";
  async function invite(
    page: Page,
    requireApproval: boolean,
    accessMode?: "web_view",
  ) {
    const response = await page.request.post(webOrigin + base + "invitations", {
      headers: { origin: webOrigin, [EXPECTED_PERSON_ID_HEADER]: alice.user },
      data: {
        conversationId: general,
        requireApproval,
        historyMode: "none",
        ...(accessMode === undefined
          ? {}
          : {
              accessMode,
              scopes: ["messages:read", "messages:send"],
              credentialTtlSeconds: 3600,
              expiresInSeconds: 3600,
            }),
      },
    });
    expect(response.status()).toBe(201);
    const invitation = parseCreatedInvitation(await response.json());
    if (invitation === undefined) throw new Error("Invalid invitation");
    expect(CONNECT_TOKEN_PATTERN.test(invitation.token)).toBe(true);
    expect(invitation.url === webOrigin + "/connect/" + invitation.token).toBe(
      true,
    );
    return invitation;
  }
  return {
    id,
    slug,
    general,
    vault,
    bot,
    alice,
    bob,
    sql,
    url: webOrigin + "/w/" + slug + "/",
    base,
    invite,
  };
}
async function endRoutes(
  context: Pick<BrowserContext, "pages" | "unrouteAll">,
): Promise<void> {
  await Promise.all(
    [context, ...context.pages()].map((owner) =>
      owner.unrouteAll({ behavior: "ignoreErrors" }),
    ),
  );
}

const waitingCloses = new Map<object, Error>();
const failedCloses: unknown[] = [];

export async function closeContext(
  context: Pick<BrowserContext, "pages" | "unrouteAll" | "close">,
): Promise<void> {
  waitingCloses.set(
    context,
    new Error("This close of a browser context did not end"),
  );
  try {
    await endRoutes(context);
    await context.close();
  } catch (error) {
    failedCloses.push(error);
  } finally {
    waitingCloses.delete(context);
  }
}

export const test = base.extend<{
  board: Awaited<ReturnType<typeof createWorkspace>>;
  closesOfThisTest: void;
}>({
  closesOfThisTest: [
    async ({ browserName: _browserName }, use) => {
      waitingCloses.clear();
      failedCloses.length = 0;
      await use();
      const [problem] = [...failedCloses, ...waitingCloses.values()];
      if (problem !== undefined) throw problem;
    },
    { auto: true },
  ],
  page: async ({ page }, use) => {
    await use(page);
    await endRoutes(page.context());
  },
  board: async ({ baseURL }, use) => {
    expect(baseURL).toBe(webOrigin);
    const sql = postgres(stackSetting("NECH_TEST_ADMIN_DB_URL"), {
      max: 2,
      prepare: false,
    });
    const users: string[] = [];
    try {
      await use(await createWorkspace(sql, users));
    } finally {
      await sql.end();
      await Promise.all(users.map(deleteSupabaseUser));
    }
  },
});

export type Board = Awaited<ReturnType<typeof createWorkspace>>;
export async function seedAgentToken(
  { sql, id, bot }: Pick<Board, "sql" | "id"> & { readonly bot: string },
  scopes: string[],
) {
  const connection = randomUUID(),
    token = "nech_pat_" + randomBytes(32).toString("base64url");
  await sql`insert into public.connections(id,workspace_id,participant_id,transport,provider) values (${connection},${id},${bot},'mcp','chatgpt')`;
  await sql`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes) values (${randomUUID()},${id},${bot},${connection},'machine',${hashBearerToken(token)},${scopes}::text[])`;
  return token;
}
export async function requestApproval(
  board: Board,
  input: {
    action: string;
    reason: string;
    consequences: string;
    parameters: object;
  },
) {
  const token = await seedAgentToken(board, [
    "messages:read",
    "approvals:read",
    "approvals:write",
  ]);
  const response = await fetch(apiOrigin + "/v1/approvals", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      "x-nech-workspace-id": board.id,
    },
    body: JSON.stringify({
      ...input,
      conversationId: board.general,
      requiredApproverParticipantId: board.alice.id,
      idempotencyKey: randomUUID(),
    }),
  });
  expect(response.status).toBe(201);
  const data: unknown = await response.json();
  return {
    id: field(data, "approvalId"),
    hash: field(data, "parametersSha256"),
    expires: field(data, "expiresAt"),
  };
}
export function pauseChannel(board: Board, conversationId: string) {
  return board.alice.api("policies", {
    target: { scope: "channel", conversationId },
    expectedVersion: 0,
    rules: { paused: true },
  });
}

import type { GetBillingResponseDto } from "@nech/contracts/schemas";
import { stackSetting } from "../../../../tooling/stack-settings";
export function signStripeEvent(
  payload: Readonly<Record<string, unknown>>,
  nowSec: number,
) {
  const secret = process.env.NECH_E2E_STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("Missing NECH_E2E_STRIPE_WEBHOOK_SECRET");
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", secret)
    .update(nowSec + "." + body)
    .digest("hex");
  return {
    body,
    header:
      "t=" +
      nowSec +
      ",v1=" +
      signature +
      ",v0=" +
      randomBytes(32).toString("hex"),
  };
}
export async function postStripeEvent(
  payload: Readonly<Record<string, unknown>>,
) {
  const { body, header } = signStripeEvent(
    payload,
    Math.floor(Date.now() / 1000),
  );
  const response = await fetch(apiOrigin + "/webhooks/stripe", {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": header },
    body,
  });
  const data: unknown = await response.json();
  return { status: response.status, outcome: field(data, "outcome") };
}
export async function seedBilling(
  { sql, id }: Board,
  row: Pick<GetBillingResponseDto, "plan" | "status"> & {
    customerId: string;
    subscriptionId: string;
    subscriptionCreatedSec: number;
  },
) {
  await sql`update public.billing_subscriptions set plan=${row.plan},status=${row.status},stripe_customer_id=${row.customerId},stripe_subscription_id=${row.subscriptionId},stripe_subscription_created=to_timestamp(${row.subscriptionCreatedSec}),trial_ends_at=case when ${row.status}='trialing' then now()-interval '1 minute' end where workspace_id=${id}`;
  await sql`select private.sync_workspace_plan_limits(${id})`;
}
export async function seedUsage(
  { sql, id }: Board,
  usage: Partial<Record<"monthly_messages" | "ai_tokens" | "storage", number>>,
) {
  await sql`insert into public.usage_counters(workspace_id,period_start,messages_count,ai_tokens) values (${id},private.billing_period_start(),${usage.monthly_messages ?? 0},${usage.ai_tokens ?? 0}) on conflict(workspace_id,period_start) do update set messages_count=coalesce(${usage.monthly_messages ?? null},usage_counters.messages_count),ai_tokens=coalesce(${usage.ai_tokens ?? null},usage_counters.ai_tokens)`;
  if (usage.storage !== undefined)
    await sql`update public.usage_storage set used_bytes=${usage.storage} where workspace_id=${id}`;
}
