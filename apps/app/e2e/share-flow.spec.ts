import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, type Browser, type Page } from "@playwright/test";
import { parseCreatedInvitation } from "../src/lib/contacts-model";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  isRecord,
  press,
  randomClientAddress,
  test,
  webOrigin,
} from "./support/harness";
import { addAi, joinGeneral, type Ai } from "./support/ai";
import { choosePageAction, peopleRowLink } from "./support/people";
import { notice, pane, paneButton } from "./support/work";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";

const run = promisify(execFile);
const TEXT = { headers: { accept: "text/plain" } };

interface ShareBoard {
  readonly alice: { readonly user: string };
  readonly slug: string;
  readonly general: string;
  readonly base: string;
}

function shellCall(guide: string, index: number): string {
  const call = [...guide.matchAll(/^```sh\n([\s\S]*?)^```$/gm)][index]?.[1];
  if (call === undefined) {
    throw new Error(`The answer has no call ${index + 1}:\n${guide}`);
  }
  return call;
}

async function runShell(command: string): Promise<string> {
  const curlHome = await mkdtemp(join(tmpdir(), "nech-e2e-curl-"));
  try {
    await writeFile(
      join(curlHome, ".curlrc"),
      `header = "x-forwarded-for: ${randomClientAddress()}"\n`,
    );
    const { stdout } = await run("sh", ["-c", command], {
      env: { ...process.env, CURL_HOME: curlHome },
    });
    return stdout;
  } finally {
    await rm(curlHome, { recursive: true });
  }
}

function parseRecord(text: string): Readonly<Record<string, unknown>> {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) throw new Error("Expected a JSON object");
  return value;
}

async function createThreadLink(page: Page, board: ShareBoard, root: string) {
  const response = await page.request.post(
    webOrigin + board.base + "invitations",
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
      },
      data: {
        conversationId: board.general,
        accessMode: "web_view",
        historyMode: "thread_only",
        pinnedThreadRootId: root,
        scopes: [
          "messages:read",
          "messages:send",
          "artefacts:read",
          "artefacts:write",
        ],
        expiresInSeconds: 604_800,
        credentialTtlSeconds: 604_800,
      },
    },
  );
  const created = parseCreatedInvitation(await response.json());
  if (created === undefined) throw new Error("Expected a link");
  return created;
}

async function openThread(page: Page, board: ShareBoard, root: string) {
  await page.goto(
    `${webOrigin}/w/${board.slug}/channels/general?thread=${root}`,
  );
  await expect(page.getByTestId("thread-drawer")).toBeVisible();
}

async function expectNoSidewaysScroll(page: Page, label: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
    `${label} scrolls sideways`,
  ).toBeLessThanOrEqual(0);
}

async function openGuestPage(
  browser: Browser,
  options: {
    readonly colorScheme?: "light" | "dark";
    readonly width?: number;
  } = {},
) {
  const context = await browser.newContext({
    colorScheme: options.colorScheme ?? "light",
    viewport: { width: options.width ?? 1440, height: 900 },
    extraHTTPHeaders: { "x-real-ip": randomUUID() },
  });
  return { context, tab: await context.newPage() };
}

async function installToolManager(page: Page) {
  await page.addInitScript(() => {
    const names: string[] = [];
    const legacy: string[] = [];
    Object.defineProperty(window, "toolManager", {
      configurable: true,
      value: {
        registerTool: async (tool: {
          readonly name: string;
          readonly naturalLanguageProperties?: {
            readonly outputSchema?: object;
          };
        }) => {
          if (tool.naturalLanguageProperties?.outputSchema === undefined)
            throw new TypeError("outputSchema is required");
          names.push(tool.name);
        },
      },
    });
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool: async (tool: { readonly name: string }) => {
          legacy.push(tool.name);
        },
      },
    });
    Reflect.set(window, "__toolNames", { names, legacy });
  });
}

test("[control:pending-message-share-journey] a person lets their own AIs answer a new guest alone, and the first choice is to ask", async ({
  board,
  browser,
  page,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const gemini = await addAi(board, "Gemini", board.bob.id);
  await joinGeneral(board, claude, gemini);
  const root = await board.alice.message("The export to the partner fails");
  await board.alice.login(page);
  await openThread(page, board, root);
  await page.getByTestId("share-thread-trigger").click();
  const share = page.getByTestId("share-dialog");
  await expect(
    share.getByRole("radio", { name: "Ask me first" }),
  ).toBeChecked();
  await share.getByRole("radio", { name: "By themselves" }).click();
  await expect(share).toContainText("You can end it on the page of each AI.");
  await share.getByTestId("share-submit").click();
  const url = await share.getByTestId("share-link-value").innerText();

  const { context, tab } = await openGuestPage(browser);
  try {
    await tab.goto(url);
    await tab.getByLabel("Your name").fill("Maya Lopez");
    await tab.getByRole("button", { name: "Join the chat" }).click();
    await tab.waitForURL((address) => address.pathname === "/guest");
    await share.getByRole("button", { name: "Let in" }).click();
    const messages = tab.getByTestId("guest-message-list");
    await expect(messages).toContainText("The export to the partner fails", {
      timeout: 40_000,
    });
    const [maya] = await board.sql`
      select participant_id as id from public.contacts where workspace_id = ${board.id}`;
    const reply = async (from: Ai, text: string) =>
      await from.write("messages", {
        conversationId: board.general,
        threadRootMessageId: root,
        blocks: [{ type: "text", text }],
        mentionParticipantIds: [maya?.id],
        idempotencyKey: randomUUID(),
      });
    expect(await reply(claude, "It works again.")).not.toHaveProperty(
      "waitsForPerson",
    );
    expect(await reply(gemini, "I looked at it too.")).toMatchObject({
      waitsForPerson: true,
    });
    await expect(messages).toContainText("It works again.");
    await expect(messages).not.toContainText("I looked at it too.");
  } finally {
    await closeContext(context);
  }
});

test("[control:b13-e2e-share-thread] a manager shares one thread, lets the guest in, and stops the access from one dialog", async ({
  board,
  browser,
  page,
}) => {
  const root = await board.alice.message("The export to the partner fails");
  await board.alice.message("We see error 42", board.general, root);
  await board.alice.message("An unrelated thread");
  await board.alice.login(page);
  await openThread(page, board, root);
  await page.getByTestId("share-thread-trigger").click();
  const share = page.getByTestId("share-dialog");
  await expect(share.getByTestId("share-guest-view")).toContainText(
    "2 messages",
  );
  await share.getByTestId("share-submit").click();
  const url = await share.getByTestId("share-link-value").innerText();
  await expect(share.getByTestId("share-link-message")).toContainText(url);
  const [stored] = await board.sql`
    select history_mode, pinned_thread_root_id, require_approval, credential_ttl_seconds
    from public.invitations where workspace_id = ${board.id}`;
  expect(stored).toEqual({
    history_mode: "thread_only",
    pinned_thread_root_id: root,
    require_approval: true,
    credential_ttl_seconds: 604_800,
  });

  const { context: guestContext, tab: guest } = await openGuestPage(browser);
  try {
    await installToolManager(guest);
    await guest.goto(url);
    await guest.getByLabel("Your name").fill("Maya Lopez");
    await guest.getByRole("button", { name: "Join the chat" }).click();
    await guest.waitForURL((address) => address.pathname === "/guest");
    await share.getByRole("button", { name: "Let in" }).click();
    const messages = guest.getByTestId("guest-message-list");
    await expect(messages).toContainText("We see error 42", {
      timeout: 40_000,
    });
    await expect(messages).not.toContainText("An unrelated thread");
    await expect
      .poll(() => guest.evaluate(() => Reflect.get(window, "__toolNames")))
      .toEqual({
        names: [
          "nech_get_channel_context",
          "nech_list_messages",
          "nech_post_message",
          "nech_list_artefacts",
          "nech_get_artefact",
          "nech_publish_artefact",
        ],
        legacy: [],
      });
    await page.goto(`${webOrigin}/w/${board.slug}/channels/vault`);
    await page.getByTestId("share-trigger").click();
    await expect(share.getByText("No guests.")).toBeVisible();
    await page.goto(`${webOrigin}/w/${board.slug}/channels/general`);
    await page.getByTestId("share-trigger").click();
    await share.getByRole("button", { name: "Stop access" }).click();
    await page.getByRole("button", { name: "Confirm stop access" }).click();
    await expect(guest.getByTestId("guest-terminal-state")).toBeVisible({
      timeout: 20_000,
    });
  } finally {
    await closeContext(guestContext);
  }
});

test("[control:b13-e2e-stop-link] a manager stops a live link of each access mode from the dialog", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("Release plan");
  await board.alice.login(page);
  const links = [
    await createThreadLink(page, board, root),
    await board.invite(page, true),
  ];
  await page.getByTestId("share-trigger").click();
  const share = page.getByTestId("share-dialog");
  const stop = share.getByRole("button", { name: "Stop link" });
  for (const left of [1, 0]) {
    await expect(stop).toHaveCount(left + 1);
    await stop.first().click();
    await page.getByRole("button", { name: "Confirm stop link" }).click();
    await expect(stop).toHaveCount(left);
  }
  for (const { url } of links)
    expect((await fetch(url, TEXT)).status).toBe(404);
});

test("[control:b13-e2e-stop-guest] a manager stops a guest of each access mode", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("Release plan");
  await board.alice.login(page);
  const links = [
    (await createThreadLink(page, board, root)).url,
    (await board.invite(page, true)).url,
  ];
  const credentials: string[] = [];
  for (const url of links) {
    const guide = await (await fetch(url, TEXT)).text();
    const check = shellCall(await runShell(shellCall(guide, 0)), 0);
    expect(await runShell(check)).toContain("CONTACT_PENDING_APPROVAL");
    credentials.push(check);
  }
  await page.getByTestId("share-trigger").click();
  const share = page.getByTestId("share-dialog");
  const stop = share.getByRole("button", { name: "Stop access" });
  for (const left of [1, 0]) {
    await expect(stop).toHaveCount(left + 1);
    await stop.first().click();
    await page.getByRole("button", { name: "Confirm stop access" }).click();
    await expect(stop).toHaveCount(left);
  }
  const states = await Promise.all(credentials.map(runShell));
  expect(
    states.map((state) => field(parseRecord(state).error, "code")),
  ).toEqual(["UNAUTHENTICATED", "UNAUTHENTICATED"]);
});

test("[control:b13-e2e-share-hidden] a member and an archived channel have no Share button in a thread", async ({
  board,
  browser,
  page,
}) => {
  const root = await board.alice.message("Release plan");
  await board.bob.login(page);
  await openThread(page, board, root);
  await expect(page.getByTestId("thread-drawer")).toContainText("Release plan");
  await expect(page.getByTestId("share-thread-trigger")).toHaveCount(0);

  const context = await browser.newContext();
  try {
    const owner = await context.newPage();
    await board.alice.login(owner);
    await openThread(owner, board, root);
    await expect(owner.getByTestId("share-thread-trigger")).toBeVisible();
    await board.sql`update public.conversations set archived_at = now() where id = ${board.general}`;
    await owner.reload();
    await expect(owner.getByTestId("thread-drawer")).toContainText(
      "Release plan",
    );
    await expect(owner.getByTestId("share-thread-trigger")).toHaveCount(0);
  } finally {
    await closeContext(context);
  }
});

test("[control:b13-e2e-harness] a harness joins, reads and writes with only the shell calls of the guide", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("The export to the partner fails");
  await board.alice.login(page);
  const { url } = await createThreadLink(page, board, root);
  const first = await fetch(url, TEXT);
  expect(first.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  const joined = await runShell(shellCall(await first.text(), 0));
  const check = shellCall(joined, 0);
  const read = shellCall(joined, 1);
  const write = shellCall(joined, 2);
  expect(await runShell(check)).toContain("CONTACT_PENDING_APPROVAL");
  const [contact] = await board.sql<{ id: string }[]>`
    select id from public.contacts where workspace_id = ${board.id}`;
  await board.alice.api("contacts/approve", { contactId: contact?.id });
  expect(parseRecord(await runShell(check))).toMatchObject({
    status: "active",
    pinnedThreadRootId: root,
  });
  expect(await runShell(read)).toContain("The export to the partner fails");
  field(parseRecord(await runShell(write)));
  await openThread(page, board, root);
  await expect(page.getByTestId("thread-drawer")).toContainText(
    "Hello, I joined this chat.",
  );
});

test("[control:b13-e2e-formats] one link gives a page, JSON and a guide, and each read leaves it unused", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("Release plan");
  await board.alice.login(page);
  const { url, token } = await createThreadLink(page, board, root);
  const answers = await Promise.all(
    ["text/html", "application/json", "text/plain", "*/*"].map(
      async (accept) => {
        const response = await fetch(url, { headers: { accept } });
        return [
          response.status,
          response.headers.get("content-type")?.split(";")[0],
          (await response.text()).includes(token),
        ];
      },
    ),
  );
  expect(answers).toEqual([
    [200, "text/html", false],
    [200, "application/json", false],
    [200, "text/plain", true],
    [200, "text/html", false],
  ]);
  const cut = url.slice(0, -5);
  const lost = await page.goto(cut);
  expect(lost?.status()).toBe(404);
  await expect(
    page.getByRole("heading", { name: "This link does not open a chat" }),
  ).toBeVisible();
  const program = await fetch(cut, { headers: { accept: "application/json" } });
  expect([program.status, await program.json()]).toEqual([
    404,
    {
      error: {
        code: "INVITE_UNAVAILABLE",
        message: "invitation is unavailable",
      },
    },
  ]);
  const [stored] = await board.sql`
    select redeemed_at from public.invitations where workspace_id = ${board.id}`;
  expect(stored).toEqual({ redeemed_at: null });
});

const WIDTHS = [1440, 390] as const;

async function expectCleanPage(page: Page, label: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await assertZeroAxeViolations(page, `${label} ${width}`);
    await expectNoSidewaysScroll(page, `${label} ${width}`);
  }
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`[control:b13-e2e-axe] each changed page of the share flow passes axe in the ${colorScheme} theme at 1440 and 390 px`, async ({
    board,
    browser,
    page,
  }) => {
    test.setTimeout(150_000);
    const root = await board.alice.message("The export fails");
    await page.emulateMedia({ colorScheme });
    await board.alice.login(page);
    const { url } = await createThreadLink(page, board, root);
    const share = page.getByTestId("share-dialog");
    for (const width of WIDTHS) {
      const label = `${colorScheme} ${width}`;
      await page.setViewportSize({ width, height: 900 });
      await openThread(page, board, root);
      await page.getByTestId("share-thread-trigger").click();
      await expect(
        share.getByRole("button", { name: "Stop link" }).first(),
      ).toBeVisible();
      await share.getByRole("button", { name: "More options" }).click();
      await assertZeroAxeViolations(page, "share dialog " + label);
      await expectNoSidewaysScroll(page, "share dialog " + label);
      await share.getByTestId("share-submit").click();
      await expect(share.getByTestId("share-link-value")).toBeVisible();
      await assertZeroAxeViolations(page, "ready link " + label);
      await expectNoSidewaysScroll(page, "ready link " + label);
    }

    const { context, tab } = await openGuestPage(browser, { colorScheme });
    try {
      await tab.goto(url);
      for (const [client, step] of [
        ["Harness", "Give one message to your harness"],
        ["App", "Open this link in the ChatGPT desktop app"],
        ["Other", "Get a token for your own client"],
        ["Browser", "Talk here, in this browser"],
      ] as const) {
        await tab.getByRole("tab", { name: client }).click();
        await expect(tab.getByRole("heading", { name: step })).toBeVisible();
        await expectCleanPage(tab, `${client} ${colorScheme}`);
      }
      await expect(tab.getByTestId("connect-guide")).toContainText(
        url.slice(-20),
      );
      await tab.getByLabel("Your name").fill("Maya Lopez");
      await tab.getByRole("button", { name: "Join the chat" }).click();
      await expect(
        tab.getByTestId("guest-pending-approval-alert"),
      ).toBeVisible();
      await expectCleanPage(tab, "waiting guest " + colorScheme);

      await page.goto(`${webOrigin}/w/${board.slug}/contacts`);
      const guest = peopleRowLink(page, "Maya Lopez");
      await expect(guest).toHaveText("Maya Lopez, waits for you");
      await expectCleanPage(page, "guests " + colorScheme);
      await choosePageAction(page, /^Invite links \(2 open\)$/u);
      await pane(page)
        .getByRole("button", { name: /^Before/u })
        .click();
      await expect(pane(page).getByText("Used", { exact: true })).toBeVisible();
      await expectCleanPage(page, "invite links " + colorScheme);
      await page.keyboard.press("Escape");
      await expect(pane(page)).toHaveCount(0);
      await guest.click();
      await press(paneButton(page, "Let it in"));
      await expect(notice(page)).toContainText("Maya Lopez is in now.");
      await expect(tab.getByTestId("guest-messages-panel")).toBeVisible({
        timeout: 40_000,
      });
      await tab.getByRole("button", { name: "Before you write" }).click();
      await expect(tab.getByTestId("webmcp-status")).toBeVisible();
      await expectCleanPage(tab, "active guest " + colorScheme);

      await tab.goto(url.slice(0, -5));
      await expect(tab.getByTestId("connect-lost-page")).toBeVisible();
      await expectCleanPage(tab, "lost page " + colorScheme);
    } finally {
      await closeContext(context);
    }
  });
}
