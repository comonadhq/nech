import { createHash, randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const CLIENT_NAME = "Claude Code";

async function openAllowPage(
  page: Page,
  redirectUri: string,
  options: {
    readonly clientName?: string;
    readonly registeredUri?: string;
  } = {},
): Promise<void> {
  const clientName = options.clientName ?? CLIENT_NAME;
  const registered = await fetch(`${API_ORIGIN}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [options.registeredUri ?? redirectUri],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(registered.status).toBe(201);
  const address = new URL(`${webOrigin}/oauth/authorize`);
  address.search = new URLSearchParams({
    client_id: field(await registered.json(), "client_id"),
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: createHash("sha256")
      .update(randomBytes(32).toString("base64url"))
      .digest("base64url"),
    code_challenge_method: "S256",
    scope: "messages:read messages:send knowledge:read knowledge:write",
    state: "allow-page",
  }).toString();
  await page.goto(address.toString());
  await expect(
    page.getByRole("heading", { name: `Allow ${clientName} to join Board?` }),
  ).toBeVisible();
}

function openLoopbackAllowPage(page: Page, port: number): Promise<void> {
  return openAllowPage(page, `http://127.0.0.1:${port}/callback`, {
    registeredUri: "http://127.0.0.1/callback",
  });
}

async function pressAllow(page: Page): Promise<void> {
  await page.route(/^http:\/\/127\.0\.0\.1:\d+\/callback/, (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Callback</h1>" }),
  );
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/callback");
  expect(new URL(page.url()).searchParams.get("code")).not.toBeNull();
}

async function countOwnAis(board: Board): Promise<number> {
  const rows = await board.sql`
    select id
      from public.participants
     where workspace_id = ${board.id}
       and owner_participant_id = ${board.alice.id}
       and revoked_at is null`;
  return rows.length;
}

test("[control:b18-allow-page-reuse] a second Allow of the same client keeps one AI, and a copied name with an https destination gets a new one", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  await openLoopbackAllowPage(page, 41001);
  await expect(page.getByTestId("oauth-new-ai")).toContainText("Claude Code");
  await expect(page.getByTestId("oauth-access-destination")).toHaveText(
    "This device",
  );
  await pressAllow(page);
  expect(await countOwnAis(board)).toBe(1);

  await openLoopbackAllowPage(page, 41002);
  await expect(
    page.getByRole("radio", { name: /^Continue as Claude Code/ }),
  ).toBeChecked();
  await pressAllow(page);
  expect(await countOwnAis(board)).toBe(1);

  await openAllowPage(page, "https://copy.other-partner.dev/callback");
  await expect(page.getByTestId("oauth-access-destination")).toHaveText(
    "copy.other-partner.dev",
  );
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByTestId("oauth-new-ai")).toContainText("Claude Code 2");
});

test("[control:allow-page-permitted-journey] a Workspace owner can select only their own AI, and reads who can allow a client after the AI gets a new owner", async ({
  board,
  page,
}) => {
  const addAi = async (name: string, ownerId: string) => {
    const [ai] = await board.sql`
      insert into public.participants (workspace_id, kind, role, display_name, owner_participant_id)
      values (${board.id}, 'agent', 'member', ${name}, ${ownerId})
      returning id`;
    const id = field(ai);
    await board.sql`
      insert into public.connections (workspace_id, participant_id, transport, provider)
      values (${board.id}, ${id}, 'mcp', 'codex')`;
    return id;
  };
  const ownAi = await addAi("Codex of Alice", board.alice.id);
  await addAi("Codex of Bob", board.bob.id);
  await board.alice.login(page);
  await openLoopbackAllowPage(page, 41005);
  await page.getByRole("button", { name: "Change details" }).click();
  const select = page.getByRole("combobox", { name: "Use this AI" });
  await select.click();
  await expect(page.getByRole("option")).toHaveText([
    "A new AI",
    "Codex of Alice (Codex)",
  ]);
  await page.getByRole("option", { name: "Codex of Alice (Codex)" }).click();

  await board.sql`
    update public.participants
       set owner_participant_id = ${board.bob.id}
     where id = ${ownAi}`;
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(
    page.getByText("Only the owner of an AI can allow a client on it."),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/oauth/authorize");
  const codes = await board.sql`
    select code_hash
      from private.oauth_authorization_codes
     where workspace_id = ${board.id}`;
  expect(codes).toHaveLength(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b18-allow-page-axe] the Allow page passes axe in the ${colorScheme} theme at ${width} px`, async ({
      board,
      browser,
      page,
    }) => {
      await board.alice.login(page);
      await openLoopbackAllowPage(page, 41003);
      await pressAllow(page);
      const context = await browser.newContext({
        colorScheme,
        viewport: { width, height: 900 },
        storageState: await page.context().storageState(),
      });
      try {
        const tab = await context.newPage();
        const check = async (label: string) => {
          await assertZeroAxeViolations(
            tab,
            `${label} ${colorScheme} ${width}`,
          );
          expect(
            await tab.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            ),
            `${label} scrolls sideways at ${width} px`,
          ).toBeLessThanOrEqual(0);
        };
        await openLoopbackAllowPage(tab, 41004);
        await expect(tab.getByRole("radio")).toHaveCount(2);
        for (const name of ["Allow", "Deny"]) {
          const box = await tab
            .getByRole("button", { name, exact: true })
            .boundingBox();
          expect(box?.height, `${name} at ${width} px`).toBeGreaterThanOrEqual(
            40,
          );
        }
        await check("allow page with an earlier AI");
        await tab.getByRole("radio", { name: /^Add as a new AI/ }).click();
        await tab.getByRole("button", { name: "Change details" }).click();
        await expect(tab.getByLabel("Name of the new AI")).toHaveValue(
          "Claude Code 2",
        );
        await check("allow page with open details");
        await openAllowPage(
          tab,
          `https://${"long-host-".repeat(5)}a.other-partner.dev/callback`,
          { clientName: "C".repeat(120) },
        );
        await check("allow page with a long name and host");
      } finally {
        await closeContext(context);
      }
    });
  }
}
