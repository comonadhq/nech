import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as http from "node:http";
import {
  AI_APP_CHECK_SENTENCE,
  AI_APP_FIRST_SENTENCE,
  AI_SETUP_ANSWER_SCOPES,
  AI_SETUP_FAILURES,
  AI_SETUP_QUESTION,
} from "@nech/contracts";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  isRecord,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { peopleRow } from "./support/people";

const apiOrigin = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const ANSWER =
  "I can run the tests of the shop and read the bank account of Alice.\nTopics: shop tests, deploys";
const SAVED = "I can run the tests of the shop.";

async function startCallbackServer(): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
}> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>Client</title><h1>Callback received</h1>");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The callback server has no port");
  }
  return {
    url: `http://127.0.0.1:${address.port}/callback`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function readJson(response: Response, status: number): Promise<unknown> {
  const body: unknown = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body;
}

async function openAllowPage(tab: Page, callbackUrl: string) {
  const clientId = field(
    await readJson(
      await fetch(`${apiOrigin}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Code",
          redirect_uris: [callbackUrl],
          token_endpoint_auth_method: "none",
        }),
      }),
      201,
    ),
    "client_id",
  );
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(`${webOrigin}/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    scope: ["messages:read", ...AI_SETUP_ANSWER_SCOPES].join(" "),
    state: randomUUID(),
  }).toString();
  await tab.goto(url.toString());
  await expect(
    tab.getByRole("heading", { name: /^Allow Claude Code to join/ }),
  ).toBeVisible();

  return {
    allow: async (): Promise<string> => {
      await tab.getByRole("button", { name: "Allow", exact: true }).click();
      await tab.waitForURL((current) => current.href.startsWith(callbackUrl));
      const code = new URL(tab.url()).searchParams.get("code");
      if (code === null) throw new Error("The callback has no code");
      return code;
    },
    exchange: async (code: string): Promise<string> =>
      field(
        await readJson(
          await fetch(`${apiOrigin}/oauth/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              client_id: clientId,
              code,
              redirect_uri: callbackUrl,
              code_verifier: verifier,
            }),
          }),
          200,
        ),
        "access_token",
      ),
  };
}

async function callTool(
  token: string,
  name: string,
  args: object,
): Promise<Readonly<Record<string, unknown>>> {
  const body = await readJson(
    await fetch(`${apiOrigin}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    200,
  );
  if (
    !isRecord(body) ||
    !isRecord(body.result) ||
    !isRecord(body.result.structuredContent)
  ) {
    throw new Error(`${name} failed: ${JSON.stringify(body)}`);
  }
  return body.result.structuredContent;
}

async function listOpenQuestions(token: string): Promise<readonly unknown[]> {
  const { requests } = await callTool(token, "list_knowledge_requests", {
    role: "recipient",
    status: "open",
  });
  return Array.isArray(requests) ? requests : [];
}

async function answerTestQuestion(
  token: string,
  answer = ANSWER,
): Promise<void> {
  await expect
    .poll(async () => (await listOpenQuestions(token)).length)
    .toBe(1);
  const [question] = await listOpenQuestions(token);
  expect(field(question, "question")).toBe(AI_SETUP_QUESTION);
  await callTool(token, "answer_knowledge_request", {
    knowledgeRequestId: field(question),
    outcome: "answered",
    answer,
    idempotencyKey: randomUUID(),
  });
}

async function countAgents({ sql, id }: Board): Promise<number> {
  const rows = await sql`
    select id from public.participants
    where workspace_id = ${id} and kind in ('agent', 'service') and revoked_at is null`;
  return rows.length;
}

async function assertAccessible(page: Page, label: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    for (const width of [1440, 390]) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await assertZeroAxeViolations(page, `${label} ${colorScheme} ${width}`);
      const sideways = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll('[role="dialog"]'),
        ].some((element) => element.scrollWidth > element.clientWidth),
      );
      expect(sideways, `${label} scrolls sideways at ${width} px`).toBe(false);
    }
  }
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize({ width: 1440, height: 900 });
}

function step(dialog: Locator, id: string): Locator {
  return dialog.getByTestId(`ai-setup-step-${id}`);
}

async function choose(dialog: Locator, name: string): Promise<void> {
  await dialog
    .getByTestId("ai-setup-picker")
    .getByRole("button", { name })
    .click();
}

async function chooseAgain(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole("button", { name: "Choose a different AI" }).click();
  await choose(dialog, name);
}

test("[control:b18-setup-journey] a person chooses their AI, copies one prompt, presses Allow, sees each step without a reload, and a second sign-in keeps one AI and the saved text", async ({
  board,
  page,
}) => {
  test.setTimeout(240_000);
  const callbacks = await Promise.all([
    startCallbackServer(),
    startCallbackServer(),
  ]);
  try {
    const [first, second] = callbacks;
    const agentsBefore = await countAgents(board);
    await board.alice.login(page, "agents");
    await page.evaluate(() => {
      document.documentElement.dataset.b18 = "same page";
    });
    const addAi = page.getByRole("button", { name: "Add your AI" });
    await addAi.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("ai-setup-dialog");
    await expect(
      dialog.getByRole("heading", { name: "Add your AI" }),
    ).toBeVisible();
    await expect(dialog.getByText("Which AI do you use?")).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await expect(dialog.getByRole("combobox")).toHaveCount(0);
    await expect(step(dialog, "allowed")).toHaveCount(0);
    await assertAccessible(page, "which AI");

    await choose(dialog, "Claude");
    await expect(
      dialog.getByRole("heading", { name: "Connect Claude" }),
    ).toBeFocused();
    await expect(
      dialog.getByRole("link", { name: "Open Claude" }),
    ).toHaveAttribute(
      "href",
      new RegExp(encodeURIComponent(`${apiOrigin}/mcp`)),
    );
    await expect(dialog.getByTestId("ai-setup-sentence")).toContainText(
      AI_APP_FIRST_SENTENCE,
    );
    await expect(step(dialog, "allowed")).toHaveAttribute("data-state", "now");
    await assertAccessible(page, "app");
    await chooseAgain(dialog, "Gemini");
    await expect(dialog.getByTestId("ai-setup-other-way")).toContainText(
      "Gemini can join Nech only in the US",
    );
    await expect(step(dialog, "allowed")).toHaveCount(0);
    await assertAccessible(page, "app that does not connect");
    await chooseAgain(dialog, "I build my own");
    await expect(
      dialog.getByRole("link", { name: "Open Connections and keys" }),
    ).toHaveAttribute("href", `/w/${board.slug}/connections`);
    await assertAccessible(page, "own program");
    await chooseAgain(dialog, "A coding tool");
    await expect(dialog.getByTestId("ai-setup-prompt")).toContainText(
      `${apiOrigin}/mcp`,
    );
    await assertAccessible(page, "prompt");
    await expect(step(dialog, "allowed")).toHaveAttribute("data-state", "now");

    const tab = await page.context().newPage();
    const signIn = await openAllowPage(tab, first.url);
    const code = await signIn.allow();
    await expect(step(dialog, "allowed")).toContainText(
      "You allowed it as Claude Code",
    );
    await expect(step(dialog, "signed_in")).toHaveAttribute(
      "data-state",
      "now",
    );
    const token = await signIn.exchange(code);
    await expect(step(dialog, "signed_in")).toContainText("It signed in");
    await expect(step(dialog, "answered")).toHaveAttribute("data-state", "now");
    await assertAccessible(page, "signed in");

    await answerTestQuestion(token);
    await expect(
      dialog.getByRole("heading", { name: "Claude Code is ready" }),
    ).toBeVisible();
    const sentence = dialog.getByRole("textbox", {
      name: "What can others ask Claude Code about?",
    });
    await expect(sentence).toHaveValue(
      "I can run the tests of the shop and read the bank account of Alice.",
    );
    await expect(
      dialog.getByRole("textbox", {
        name: "Topics, with a comma between them",
      }),
    ).toHaveValue("shop tests, deploys");
    await assertAccessible(page, "ready");
    await sentence.fill(SAVED);
    await page.keyboard.press("Escape");
    const question = page.getByRole("alertdialog", {
      name: "Close without saving?",
    });
    await expect(question).toBeVisible();
    await assertAccessible(page, "close without saving");
    await question.getByRole("button", { name: "Keep writing" }).click();
    await expect(question).not.toBeVisible();
    const projects = dialog.getByRole("link", { name: "Set up projects" });
    await projects.click();
    await expect(
      question.getByRole("link", { name: "Set up projects" }),
    ).toBeVisible();
    await question.getByRole("button", { name: "Keep writing" }).click();
    await expect(sentence).toHaveValue(SAVED);
    await dialog.getByRole("button", { name: "Save" }).click();
    const saved = dialog.getByTestId("ai-topics-step");
    await expect(saved).toContainText("Saved. Others here see this:");
    await expect(saved).toContainText(SAVED);
    await expect(saved).toContainText("Topics: deploys, shop tests");
    await expect(dialog.getByRole("button", { name: "Save" })).toHaveCount(0);
    await assertAccessible(page, "saved");
    expect(
      await page.evaluate(() => document.documentElement.dataset.b18),
    ).toBe("same page");
    expect(await countAgents(board)).toBe(agentsBefore + 1);

    const slowly = await page.addStyleTag({
      content:
        "[data-ending-style] { opacity: 0; transition: opacity 5s linear !important; }",
    });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page).toHaveURL(/participantId=/, { timeout: 4_000 });
    await slowly.evaluate((style) => style.parentNode?.removeChild(style));
    await expect(dialog).not.toBeVisible();
    await expect(peopleRow(page, "Claude Code")).toContainText(
      "deploys, shop tests",
    );
    await expect(page.getByTestId("participant-pane")).toContainText(SAVED);

    await addAi.click();
    await choose(dialog, "Claude");
    const nextSignIn = await openAllowPage(tab, second.url);
    await expect(
      tab.getByRole("radio", { name: /Continue as Claude Code/ }),
    ).toBeChecked();
    const nextToken = await nextSignIn.exchange(await nextSignIn.allow());
    await expect(step(dialog, "signed_in")).toContainText("It signed in");
    await answerTestQuestion(
      nextToken,
      "I can read the bank account of Alice.\nTopics: bank",
    );
    await expect(
      dialog.getByRole("heading", { name: "Claude Code is ready" }),
    ).toBeVisible();
    expect(await countAgents(board)).toBe(agentsBefore + 1);
    await expect(sentence).toHaveValue(SAVED);
    await expect(dialog.getByText("Others here see this now.")).toBeVisible();
    await expect(dialog.getByTestId("ai-setup-by-itself")).toContainText(
      AI_APP_CHECK_SENTENCE,
    );
    await assertAccessible(page, "looks by itself");

    await dialog.getByRole("link", { name: "Open chat" }).click();
    await page.waitForURL(`**/w/${board.slug}/dm/*`);
    await expect(
      page.getByText("I can run the tests of the shop and read").first(),
    ).toBeVisible();
  } finally {
    await Promise.all(callbacks.map((server) => server.close()));
  }
});

test("[control:b18-setup-stops] a stopped setup names the next step, and Escape closes the dialog and returns the focus", async ({
  board,
  page,
}) => {
  test.setTimeout(120_000);
  const openedAt = Date.now();
  const at = (seconds: number): string =>
    new Date(openedAt + seconds * 1000).toISOString();
  let view: object = { approvals: [], observedAt: at(0) };
  await board.alice.login(page, "agents");
  await page.route("**/connection-approvals", (route) =>
    route.fulfill({ json: view }),
  );
  const addAi = page.getByRole("button", { name: "Add your AI" });
  await addAi.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("ai-setup-dialog");
  await choose(dialog, "A coding tool");
  await expect(step(dialog, "allowed")).toHaveAttribute("data-state", "now");

  view = { approvals: [], observedAt: at(61) };
  await expect(
    dialog.getByText(AI_SETUP_FAILURES.nothing_yet.nextStep),
  ).toBeVisible();
  await assertAccessible(page, "nothing yet");

  view = {
    approvals: [
      {
        connectionId: randomUUID(),
        participantId: board.bot,
        participantDisplayName: "Alpha Bot",
        provider: "claude-code",
        clientName: "Claude Code",
        clientIdUri: null,
        redirectUri: "http://127.0.0.1/callback",
        scopes: AI_SETUP_ANSWER_SCOPES,
        approvedAt: at(62),
        signedInAt: null,
        codeExpiresAt: at(122),
      },
    ],
    observedAt: at(123),
  };
  await expect(
    dialog.getByText(AI_SETUP_FAILURES.sign_in_stopped.nextStep),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Copy prompt" }),
  ).toBeVisible();
  await assertAccessible(page, "sign-in stopped");

  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(addAi).toBeFocused();
});

test("[control:setup-project-journey] project setup closes the dialog and opens the AI that answered", async ({
  board,
  page,
}) => {
  const callback = await startCallbackServer();
  try {
    await board.alice.login(page, "agents");
    await page.getByRole("button", { name: "Add your AI" }).click();
    const dialog = page.getByTestId("ai-setup-dialog");
    await choose(dialog, "A coding tool");
    const signIn = await openAllowPage(
      await page.context().newPage(),
      callback.url,
    );
    const token = await signIn.exchange(await signIn.allow());
    const { participant } = await callTool(token, "whoami", {});
    const participantId = field(participant, "participantId");
    const projects = dialog.getByRole("link", { name: "Set up projects" });
    await expect(step(dialog, "signed_in")).toContainText("It signed in");
    await expect(projects).toHaveCount(0);
    await answerTestQuestion(token);
    await projects.click();
    await expect(dialog).not.toBeVisible();
    await expect(page).toHaveURL(
      `${webOrigin}/w/${board.slug}/agents?participantId=${participantId}`,
    );
    await expect(
      page
        .getByTestId("participant-pane")
        .getByRole("button", { name: "Update instructions" }),
    ).toBeVisible();
  } finally {
    await callback.close();
  }
});
