import { expect, type Page } from "@playwright/test";
import { EARLY_PRESS_SCRIPT } from "../src/lib/early-press";
import {
  choose,
  closeContext,
  PLACE_IS_STEADY_MS,
  test,
} from "./support/harness";
import { choosePerson, PERSON_OF_REQUEST } from "./support/work";

async function openBeforeScripts(page: Page, address: string) {
  const scripts = Promise.withResolvers<void>();
  const calls: string[] = [];
  const pageAnswers: number[] = [];
  page.on("request", (request) => calls.push(request.url()));
  page.on("response", (response) => {
    if (response.request().isNavigationRequest())
      pageAnswers.push(response.status());
  });
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.goto(address, { waitUntil: "commit" });
  return {
    calls,
    pageAnswers,
    startScripts: () => scripts.resolve(),
    async submit(button: string) {
      await page.getByRole("button", { name: button, exact: true }).click();
      await page.waitForTimeout(PLACE_IS_STEADY_MS);
      expect(pageAnswers).toEqual([200]);
    },
  };
}

function findText(addresses: readonly string[], texts: readonly string[]) {
  return addresses.filter((address) =>
    texts.some((text) => decodeURIComponent(address).includes(text)),
  );
}

test("[control:form-sign-in] a sign-in before the scripts are ready stays in its fields and out of each address, and the next press works", async ({
  board,
  page,
}) => {
  const { email, password } = board.alice;
  const signIn = `/login?next=${encodeURIComponent(`/w/${board.slug}/channels/general`)}`;
  const early = await openBeforeScripts(page, signIn);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await early.submit("Sign in");
  expect(findText(early.calls, [email, password])).toEqual([]);
  await expect(page).toHaveURL(signIn);

  early.startScripts();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.getByLabel("Password")).toHaveValue(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  expect(findText(early.calls, [email, password])).toEqual([]);
});

test("[control:form-sign-up] a new account before the scripts are ready stays in its fields and out of each address", async ({
  page,
}) => {
  const email = "early@nech.test";
  const password = "Early!password";
  const early = await openBeforeScripts(page, "/login?mode=signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await early.submit("Create account");
  expect(findText(early.calls, [email, password])).toEqual([]);
  await expect(page).toHaveURL("/login?mode=signup");
  early.startScripts();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await expect(page.getByLabel("Password")).toHaveValue(password);
});

test("[control:form-guest] a guest who joins before the scripts are ready keeps the name, and the next press works", async ({
  board,
  browser,
  page,
}) => {
  await board.alice.login(page);
  const invitation = await board.invite(page, false, "web_view");
  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    const early = await openBeforeScripts(guest, invitation.url);
    await guest.getByLabel("Your name").fill("Early Guest");
    await early.submit("Join the chat");
    expect(findText(early.calls, ["Early Guest", "Early+Guest"])).toEqual([]);
    await expect(guest).toHaveURL(invitation.url);
    early.startScripts();
    await guest.waitForLoadState("networkidle");
    await expect(guest.getByLabel("Your name")).toHaveValue("Early Guest");
    await guest.getByRole("button", { name: "Join the chat" }).click();
    await guest.waitForURL(({ pathname }) => pathname === "/guest");
  } finally {
    await closeContext(context);
  }
});

test("[control:form-old-address] the address of the sign-in page keeps only its own parameters", async ({
  page,
}) => {
  await page.goto(
    "/login?email=old%40nech.test&password=Old%21password&next=%2Fonboarding&mode=signup",
  );
  await expect(page).toHaveURL("/login?next=%2Fonboarding&mode=signup");
});

const TEXT = "The offer for the fair";

test("[control:early-press-chat] a message stays in its field when the press comes before the scripts, and the next press sends it one time", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  const early = await openBeforeScripts(page, `${board.url}channels/general`);
  const composer = page.getByRole("textbox", { name: "Message #general" });
  const send = page.getByRole("button", { name: "Send message", exact: true });
  const countSent = async () =>
    (
      await board.sql`select id from public.messages
        where conversation_id = ${board.general} and sender_participant_id = ${board.alice.id}`
    ).length;
  const before = await countSent();
  await composer.pressSequentially(TEXT);
  await early.submit("Send message");
  early.startScripts();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(composer).toHaveValue(TEXT);
  expect(await countSent()).toBe(before);
  await send.click();
  await expect(composer).toHaveValue("");
  await expect.poll(countSent).toBe(before + 1);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  expect(await countSent()).toBe(before + 1);
});

test("[control:early-press-request] a new request stays in its fields when the press comes before the scripts, and the next press sends it one time", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  const early = await openBeforeScripts(page, `${board.url}work?new=request`);
  const task = page.getByLabel("Task", { exact: true });
  const details = page.getByLabel("Details", { exact: true });
  const readRequests = () =>
    board.sql<{ title: string; body: string }[]>`select title, body
      from public.requests where workspace_id = ${board.id}`;
  await task.pressSequentially(TEXT);
  await details.pressSequentially("Twelve tables");
  await early.submit("Send request");
  early.startScripts();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(task).toHaveValue(TEXT);
  await expect(details).toHaveValue("Twelve tables");
  expect(await readRequests()).toEqual([]);
  await choosePerson(page, PERSON_OF_REQUEST, "Bob Member");
  await choose(page, "Chat", "#general");
  await page.getByRole("button", { name: "Send request", exact: true }).click();
  const sent = [{ title: TEXT, body: "Twelve tables" }];
  await expect.poll(readRequests).toEqual(sent);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  expect(await readRequests()).toEqual(sent);
});

const OWN_WAYS: Readonly<Record<string, readonly [string, readonly string[]]>> =
  {
    "a form with no address stays": [
      '<form method="post"><button>Go</button></form>',
      [],
    ],
    "a form with an address goes there": [
      '<form method="post" action="/there"><button>Go</button></form>',
      ["/there"],
    ],
    "a button with an address goes there": [
      '<form method="post"><button formaction="/there">Go</button></form>',
      ["/there"],
    ],
    "a form of a dialog closes the dialog": [
      '<dialog open><form method="dialog"><button>Go</button></form></dialog>',
      [],
    ],
    "a button of a dialog closes the dialog": [
      '<dialog open><form method="post"><button formmethod="dialog">Go</button></form></dialog>',
      [],
    ],
  };

for (const [name, [form, addresses]] of Object.entries(OWN_WAYS))
  test(`[control:early-press-own-way] ${name}`, async ({ page }) => {
    const posts: string[] = [];
    await page.route("http://form.nech.test/**", async (route) => {
      const request = route.request();
      if (request.method() === "POST")
        posts.push(new URL(request.url()).pathname);
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><head><script>${EARLY_PRESS_SCRIPT}</script></head><body>${form}</body>`,
      });
    });
    await page.goto("http://form.nech.test/form");
    await page.getByRole("button", { name: "Go" }).click();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    expect(posts).toEqual(addresses);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });
