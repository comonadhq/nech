import { expect, type Locator, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  closeContext,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

async function holdScripts(page: Page): Promise<() => void> {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  return scripts.resolve;
}

const waitUntilReady = (control: Locator) =>
  expect
    .poll(() =>
      control.evaluate((node) =>
        Object.keys(node).some((key) => key.startsWith("__reactFiber")),
      ),
    )
    .toBe(true);

const addButtonOfPasswordManager = (beside: Locator) =>
  beside.evaluate((node) =>
    node.after(document.createElement("password-manager-button")),
  );

for (const [form, address] of [
  ["Sign in", "/login"],
  ["Create account", "/login?mode=signup"],
] as const)
  for (const hasManager of [false, true])
    test(`[control:sign-in-early-text] "${form}" keeps an e-mail and a password that a person types before the page is ready, ${hasManager ? "also with the button of a password manager in the form" : "and the person can go on"}`, async ({
      page,
    }) => {
      const release = await holdScripts(page);
      await page.goto(webOrigin + address, { waitUntil: "commit" });
      const tab = page.getByRole("tab", { name: form, exact: true });
      const email = page.getByLabel("Email");
      const password = page.getByLabel("Password");
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await email.fill("lena@shop.test");
      await password.fill("a long password");
      if (hasManager) await addButtonOfPasswordManager(password);
      release();
      await waitUntilReady(tab);
      await expect(email).toHaveValue("lena@shop.test");
      await expect(password).toHaveValue("a long password");
      await email.press("End");
      await page.keyboard.type("x");
      await expect(email).toHaveValue("lena@shop.testx");
      await expect(password).toHaveValue("a long password");
    });

test("[control:workspace-early-text] an early name of a new workspace stays, and the address follows from it", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  const release = await holdScripts(page);
  await page.goto(webOrigin + "/onboarding", { waitUntil: "commit" });
  const name = page.getByLabel("Workspace name");
  await name.fill("Lena and Sons");
  await page.getByLabel(/display name/).fill("Lena");
  release();
  await waitUntilReady(name);
  const slug = page.getByLabel("Workspace URL slug");
  await expect(slug).toHaveValue("lena-and-sons");
  await expect(page.getByLabel(/display name/)).toHaveValue("Lena");
  await name.press("End");
  await page.keyboard.type(" 2");
  await expect(name).toHaveValue("Lena and Sons 2");
  await expect(slug).toHaveValue("lena-and-sons-2");
  await slug.fill("");
  await name.press("End");
  await page.keyboard.type("3");
  await expect(slug).toHaveValue("");
  await slug.fill("lena");
  await expect(
    page.getByRole("button", { name: "Create workspace" }),
  ).toBeEnabled();
});

async function writeAsAlice(
  page: Page,
  board: Board,
  path: string,
  data: object,
): Promise<unknown> {
  const response = await page.request.post(`${webOrigin}/api/${path}`, {
    headers: {
      origin: webOrigin,
      [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
    },
    data,
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test("[control:invite-early-text] an early display name stays on the page of an invite", async ({
  board,
  page: alicePage,
  browser,
}) => {
  const slug = `other-${crypto.randomUUID().slice(0, 8)}`;
  await board.alice.login(alicePage);
  await writeAsAlice(alicePage, board, "workspaces", { slug, name: "Other" });
  const invite = await writeAsAlice(
    alicePage,
    board,
    `workspaces/${slug}/invites`,
    { role: "member" },
  );
  const context = await browser.newContext();
  const page = await context.newPage();
  await board.bob.login(page);
  const release = await holdScripts(page);
  await page.goto(`${webOrigin}/invite/${field(invite, "rawToken")}`, {
    waitUntil: "commit",
  });
  const name = page.getByLabel(/Display name/);
  await name.fill("Bob of the shop");
  release();
  await waitUntilReady(name);
  await expect(name).toHaveValue("Bob of the shop");
  await name.press("End");
  await page.keyboard.type(" 2");
  await expect(name).toHaveValue("Bob of the shop 2");
  await closeContext(context);
});

for (const [kind, label, next] of [
  ["request", "Task", "Details"],
  ["handoff", "Name of the work", "What is done, and what is still open"],
  ["handoff", "What is done, and what is still open", "Name of the work"],
] as const)
  test(`[control:new-work-early-text] an early text in "${label}" of a new ${kind} stays, and the person goes on in the same field`, async ({
    board,
    page,
  }) => {
    await board.alice.login(page);
    const release = await holdScripts(page);
    await page.goto(`${board.url}work?new=${kind}`, { waitUntil: "commit" });
    const text = page.getByLabel(label, { exact: true });
    const other = page.getByLabel(next, { exact: true });
    await other.pressSequentially("Twelve tables");
    await text.pressSequentially("The fair");
    release();
    await waitUntilReady(text);
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    await page.keyboard.type(" in May");
    await expect(text).toHaveValue("The fair in May");
    await expect(other).toHaveValue("Twelve tables");
  });

for (const { form, path, texts } of [
  {
    form: "Upload artefact",
    path: "artefacts",
    texts: {
      "Title (optional)": "Prices of the fair",
      "Description (optional)": "All prices for May",
    },
  },
  {
    form: "Create connection",
    path: "connections",
    texts: {
      "Display name": "Fair assistant",
      "Outbound destination URL (optional, HTTPS required)":
        "https://fair.example.com/hook",
    },
  },
])
  test(`[control:settings-early-text] "${form}" keeps its texts after a press that comes before the scripts`, async ({
    board,
    page,
  }) => {
    await board.alice.login(page);
    const release = await holdScripts(page);
    await page.goto(board.url + path, { waitUntil: "commit" });
    for (const [label, text] of Object.entries(texts))
      await page.getByLabel(label, { exact: true }).fill(text);
    await page.getByRole("button", { name: form, exact: true }).click();
    release();
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    for (const [label, text] of Object.entries(texts)) {
      const field = page.getByLabel(label, { exact: true });
      await expect(field).toHaveValue(text);
      await field.press("End");
      await page.keyboard.type("x");
      await expect(field).toHaveValue(`${text}x`);
    }
  });

test("[control:early-press-focus] the focus stays on the button after an early press with the keyboard", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  const release = await holdScripts(page);
  await page.goto(`${board.url}work?new=request`, { waitUntil: "commit" });
  const send = page.getByRole("button", { name: "Send request", exact: true });
  await page.getByLabel("Task", { exact: true }).fill("The fair");
  await send.press("Enter");
  release();
  await waitUntilReady(send);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await expect(send).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Details", { exact: true })).toHaveValue("");
  await expect(page.locator("[data-slot=side-pane]")).toContainText(
    "Choose who does it.",
  );
});
