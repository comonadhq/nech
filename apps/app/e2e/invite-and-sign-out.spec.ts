import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  closeContext,
  createSupabaseUser,
  deleteSupabaseUser,
  field,
  leaveBeforeSessionEnds,
  signOut,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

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

async function createInviteAddress(
  page: Page,
  board: Board,
  workspaceSlug: string,
): Promise<string> {
  const invite = await writeAsAlice(
    page,
    board,
    `workspaces/${workspaceSlug}/invites`,
    { role: "member" },
  );
  return `${webOrigin}/invite/${field(invite, "rawToken")}`;
}

test("[control:invite-shown] Join joins the Workspace that the page shows, also after a different tab opened a second invite", async ({
  page: alicePage,
  board,
  browser,
}) => {
  const run = randomUUID().slice(0, 8);
  const otherSlug = `other-${run}`;
  await board.alice.login(alicePage);
  await writeAsAlice(alicePage, board, "workspaces", {
    slug: otherSlug,
    name: "Other",
  });
  const boardInvite = await createInviteAddress(alicePage, board, board.slug);
  const otherInvite = await createInviteAddress(alicePage, board, otherSlug);
  const secondBoardInvite = await createInviteAddress(
    alicePage,
    board,
    board.slug,
  );
  const email = `guest-${run}@nech.test`;
  const password = `Login!${randomUUID()}`;
  const guest = await createSupabaseUser(email, password);
  const context = await browser.newContext({ baseURL: webOrigin });
  try {
    const boardTab = await context.newPage();
    const otherTab = await context.newPage();
    await otherTab.goto(otherInvite);
    await boardTab.goto(boardInvite);
    await boardTab.getByRole("button", { name: "Sign in to continue" }).click();
    await boardTab.getByLabel("Email").fill(email);
    await boardTab.getByLabel("Password").fill(password);
    await boardTab
      .getByRole("button", { name: "Sign in", exact: true })
      .click();
    await expect(boardTab).toHaveURL(`${webOrigin}/invite/continue`);
    await expect(
      boardTab.getByRole("heading", { name: "Join Board" }),
    ).toBeVisible();
    expect(await boardTab.content()).not.toContain(
      new URL(boardInvite).pathname.replace("/invite/", ""),
    );
    await otherTab.getByRole("button", { name: "Sign in to continue" }).click();
    await otherTab.waitForURL(
      (url) => url.pathname !== new URL(otherInvite).pathname,
    );

    const joinOfOldClient = await context.request.post(
      `${webOrigin}/api/invites/redeem`,
      {
        headers: { origin: webOrigin, [EXPECTED_PERSON_ID_HEADER]: guest },
        data: {},
      },
    );
    expect(joinOfOldClient.status()).toBe(428);
    expect(await joinOfOldClient.json()).toEqual({
      error: {
        code: "INVALID_INPUT",
        message:
          "Nech changed after you opened this page, so it joined nothing. Load the page again, and then select Join workspace.",
      },
    });
    const answer = boardTab.waitForResponse((response) =>
      response.url().endsWith("/api/invites/redeem"),
    );
    await boardTab.getByRole("button", { name: "Join workspace" }).click();
    const status = (await answer).status();

    expect(
      await board.sql`select w.name from public.participants p
        join public.workspaces w on w.id = p.workspace_id
        where p.user_id = ${guest}`,
    ).toEqual([]);
    expect(status).toBe(409);
    await expect(
      boardTab.getByText(
        "A different tab opened a second invite, so Nech joined nothing. Load the page again to see that invite.",
      ),
    ).toBeVisible();
    await expect(
      boardTab.getByRole("link", { name: "Open workspace" }),
    ).toHaveCount(0);
    await expect(
      boardTab.getByRole("button", { name: "Join workspace" }),
    ).toBeDisabled();

    await boardTab.reload();
    await expect(
      boardTab.getByRole("heading", { name: "Join Other" }),
    ).toBeVisible();
    const lateTab = await context.newPage();
    await lateTab.goto("/invite/continue");
    const linkTab = await context.newPage();
    await linkTab.goto(boardInvite);
    await linkTab.getByRole("button", { name: "Join workspace" }).click();
    await expect(linkTab).toHaveURL(`${webOrigin}/w/${board.slug}`);
    await boardTab.getByRole("button", { name: "Join workspace" }).click();
    await expect(boardTab).toHaveURL(`${webOrigin}/w/${otherSlug}`);

    await lateTab.getByRole("button", { name: "Join workspace" }).click();
    await expect(
      lateTab.getByText(
        "This browser no longer has the invite of this page, so Nech joined nothing. Open the invite link again.",
      ),
    ).toBeVisible();

    await linkTab.goto(secondBoardInvite);
    await linkTab.getByRole("button", { name: "Join workspace" }).click();
    await expect(
      linkTab.getByRole("link", { name: "Open workspace" }),
    ).toBeVisible();
    await expect(
      linkTab.getByRole("button", { name: "Join workspace" }),
    ).toBeDisabled();
  } finally {
    await closeContext(context);
    await deleteSupabaseUser(guest);
  }
});

test("[control:sign-out-one-device] a sign-out ends the session of this browser, and a second device stays signed in until the server removes its session", async ({
  page: laptop,
  board,
  browser,
}) => {
  await board.alice.login(laptop);
  const phoneContext = await browser.newContext({ baseURL: webOrigin });
  try {
    const phone = await phoneContext.newPage();
    await board.alice.login(phone);
    const oldCookie = (await laptop.context().cookies(webOrigin))
      .map(({ name, value }) => `${name}=${value}`)
      .join("; ");
    await signOut(laptop);
    await laptop.waitForURL((url) => url.pathname === "/login");

    const readShell = (cookie: string) =>
      fetch(`${webOrigin}${board.base}shell`, { headers: { cookie } });
    expect((await readShell(oldCookie)).status).toBe(401);
    await phone.reload();
    await expect(
      phone.getByRole("button", { name: "Account menu" }),
    ).toContainText("Alice Owner");

    await leaveBeforeSessionEnds(phone);
    await board.sql`delete from auth.sessions where user_id = ${board.alice.user}::uuid`;
    await phone.goto(board.url);
    await expect(phone).toHaveURL((url) => url.pathname === "/login");
  } finally {
    await closeContext(phoneContext);
  }
});
