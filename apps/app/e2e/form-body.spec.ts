import { expect, type Page } from "@playwright/test";
import { closeContext, test } from "./support/harness";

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
      const returned = page.waitForEvent("framenavigated");
      await page.getByRole("button", { name: button, exact: true }).click();
      await returned;
      calls.push(page.url());
    },
  };
}

function findText(addresses: readonly string[], texts: readonly string[]) {
  return addresses.filter((address) =>
    texts.some((text) => decodeURIComponent(address).includes(text)),
  );
}

test("[control:form-sign-in] a sign-in before the scripts are ready keeps its text out of each address, and the next one works", async ({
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
  await expect(
    page.getByRole("heading", { name: "Sign in to Nech" }),
  ).toBeVisible();
  expect(early.pageAnswers).toEqual([200, 303, 200]);

  early.startScripts();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  expect(findText(early.calls, [email, password])).toEqual([]);
});

test("[control:form-sign-up] a new account before the scripts are ready keeps its text out of each address", async ({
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
  await expect(
    page.getByRole("heading", { name: "Create your Nech account" }),
  ).toBeVisible();
  expect(early.pageAnswers).toEqual([200, 303, 200]);
});

test("[control:form-guest] a guest who joins before the scripts are ready gets the same page again", async ({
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
    await expect(guest.getByLabel("Your name")).toBeVisible();
    expect(early.pageAnswers).toEqual([200, 303, 200]);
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
