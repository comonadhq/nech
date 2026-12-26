import { expect, type Page } from "@playwright/test";
import {
  field,
  holdPageData,
  requestApproval,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { openPeople, peopleRowLink, seedAi } from "./support/people";
import { openWork, pane, paneButton, row } from "./support/work";

test.use({ viewport: { width: 1440, height: 900 } });

const paneTitle = (page: Page) =>
  pane(page).getByRole("heading", { level: 2 }).first();

const goFromOutside = (page: Page, href: string): Promise<void> =>
  page.evaluate((target) => {
    const next: unknown = Reflect.get(window, "next");
    if (typeof next !== "object" || next === null)
      throw new Error("Next has no router here");
    const router: unknown = Reflect.get(next, "router");
    if (typeof router !== "object" || router === null)
      throw new Error("Next has no router here");
    const push: unknown = Reflect.get(router, "push");
    if (typeof push !== "function") throw new Error("The router cannot push");
    push.call(router, target);
  }, href);

interface ListPage {
  readonly path: string;
  readonly titles: readonly [first: string, second: string];
  readonly hrefs: readonly [first: string, second: string];
  readonly openList: (page: Page) => Promise<void>;
  readonly pressRow: (page: Page, title: string) => Promise<void>;
}

const LIST_PAGES: Readonly<
  Record<string, (board: Board) => Promise<ListPage>>
> = {
  Home: async (board) => {
    const titles = ["Send the offer", "Pay the invoice"] as const;
    const [one, two] = [
      await requestApproval(board, {
        action: "offer.send",
        consequences: titles[0],
        reason: "It is ready.",
        parameters: { to: "Acme" },
      }),
      await requestApproval(board, {
        action: "invoice.pay",
        consequences: titles[1],
        reason: "It is due.",
        parameters: { to: "Lind" },
      }),
    ];
    const path = `/w/${board.slug}`;
    return {
      path,
      titles,
      hrefs: [`${path}?report=${one.id}`, `${path}?report=${two.id}`],
      openList: async (page) => {
        await page.goto(`${webOrigin}${path}?whose=all`);
      },
      pressRow: (page, title) =>
        page.getByRole("link", { name: title }).first().click(),
    };
  },
  Work: async (board) => {
    const titles = ["Compare the bills", "Order the paper"] as const;
    const ids: string[] = [];
    for (const title of titles) {
      await board.alice.write("requests", {
        conversationId: board.general,
        assigneeParticipantId: board.bob.id,
        title,
        body: title,
      });
      const [stored] = await board.sql`
          select id from public.requests
           where workspace_id = ${board.id} and title = ${title}`;
      ids.push(String(stored?.id));
    }
    const path = `/w/${board.slug}/work`;
    return {
      path,
      titles,
      hrefs: [`${path}?requestId=${ids[0]}`, `${path}?requestId=${ids[1]}`],
      openList: (page) => openWork(page, board, `?holder=${board.bob.id}`),
      pressRow: (page, title) =>
        row(page, title).getByTestId("work-row").click(),
    };
  },
  "People and AI": async (board) => {
    const titles = ["Ada", "Bea"] as const;
    const ids = [
      await seedAi(board, "Ada", { personId: board.alice.id }),
      await seedAi(board, "Bea", { personId: board.alice.id }),
    ];
    const path = `/w/${board.slug}/agents`;
    return {
      path,
      titles,
      hrefs: [
        `${path}?participantId=${ids[0]}`,
        `${path}?participantId=${ids[1]}`,
      ],
      openList: (page) => openPeople(page, board, "?show=yours"),
      pressRow: (page, title) => peopleRowLink(page, title).click(),
    };
  },
};

for (const [name, prepare] of Object.entries(LIST_PAGES)) {
  test(`[control:list-e2e-other-item-pushed] on ${name}, one press on Close shows the list after a different part opened a different item`, async ({
    page,
    board,
  }) => {
    const { titles, hrefs, openList, pressRow } = await prepare(board);
    await board.alice.login(page);
    await openList(page);
    await pressRow(page, titles[0]);
    await expect(paneTitle(page)).toHaveText(titles[0]);
    await goFromOutside(page, hrefs[1]);
    await expect(paneTitle(page)).toHaveText(titles[1]);
    await paneButton(page, "Close").click();
    await expect(pane(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(pane(page)).toHaveCount(0);
    await pressRow(page, titles[1]);
    await expect(paneTitle(page)).toHaveText(titles[1]);
    await page.goBack();
    await expect(pane(page)).toHaveCount(0);
  });

  test(`[control:list-e2e-same-item-pushed] on ${name}, each row still opens after a different part opened the same item again`, async ({
    page,
    board,
  }) => {
    const { titles, hrefs, openList, pressRow } = await prepare(board);
    await board.alice.login(page);
    await openList(page);
    await pressRow(page, titles[0]);
    await expect(paneTitle(page)).toHaveText(titles[0]);
    await goFromOutside(page, hrefs[0]);
    await expect(page).toHaveURL(`${webOrigin}${hrefs[0]}`);
    await expect(paneTitle(page)).toHaveText(titles[0]);
    await page.keyboard.press("Escape");
    await expect(pane(page)).toHaveCount(0);
    await pressRow(page, titles[1]);
    await expect(paneTitle(page)).toHaveText(titles[1]);
    await page.keyboard.press("Escape");
    await expect(pane(page)).toHaveCount(0);
  });
}

test("[control:people-e2e-quick-switch] a person whom Quick switch opened above an open row closes with one press, and the rows still work", async ({
  page,
  board,
}) => {
  await seedAi(board, "Ada", { personId: board.alice.id });
  await board.alice.login(page);
  await openPeople(page, board, "?show=yours");
  await peopleRowLink(page, "Ada").click();
  await expect(paneTitle(page)).toHaveText("Ada");
  for (const name of ["Ada", "Bob Member"]) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Quick switcher").fill(name);
    await page
      .getByRole("dialog")
      .getByText(new RegExp(`^${name} @`, "u"))
      .click();
    await expect(paneTitle(page)).toHaveText(name);
  }
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await peopleRowLink(page, "Ada").click();
  await expect(paneTitle(page)).toHaveText("Ada");
});

test("[control:chat-link-back] a step back while a different chat still loads stays in the chat of the address, and a text goes there", async ({
  page,
  board,
}) => {
  await board.alice.message("The first line of the offer");
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}/channels/general`);
  await page.getByRole("button", { name: "Reply in thread" }).click();
  await expect(page.getByTestId("thread-drawer")).toBeVisible();
  const vault = await holdPageData(page, `/w/${board.slug}/channels/vault`);
  await page.getByRole("link", { name: "vault" }).first().click();
  await vault.asked;
  await page.goBack();
  await vault.letGo();
  await expect(page).toHaveURL(/\/channels\/general$/);
  await expect(page.getByTestId("thread-drawer")).toHaveCount(0);
  const field = page.getByRole("textbox", { name: /^(Message|Write in) #/ });
  await field.fill("This is for everybody in general");
  await field.press("Enter");
  await expect(
    page
      .getByTestId("message-item")
      .filter({ hasText: "This is for everybody in general" }),
  ).toBeVisible();
  const sent = await board.sql<{ chat: string }[]>`
    select conversation_id as chat from public.messages
     where workspace_id = ${board.id} and blocks::text like '%everybody in general%'`;
  expect([...sent]).toEqual([{ chat: board.general }]);
});

test("[control:chat-own-step-back] two steps back at once lead to the older chat, also when a thread opened while that chat loaded again", async ({
  page,
  board,
}) => {
  await board.alice.message("The first line of the offer");
  await board.alice.login(page);
  const chats = `${webOrigin}/w/${board.slug}/channels`;
  const link = (name: string) => page.getByRole("link", { name }).first();
  const field = page.getByRole("textbox", { name: /^(Message|Write in) #/ });
  await page.goto(`${chats}/vault`);
  await expect(field).toHaveAccessibleName(/#vault$/);
  await link("general").click();
  await expect(field).toHaveAccessibleName(/#general$/);
  const vault = await holdPageData(page, `/w/${board.slug}/channels/vault`);
  await link("vault").click();
  await vault.asked;
  await page.getByRole("button", { name: "Reply in thread" }).click();
  await expect(page).toHaveURL(/\/channels\/general\?thread=/);
  await page.evaluate(() => window.history.go(-2));
  await expect(page).toHaveURL(`${chats}/vault`);
  await vault.letGo();
  await expect(field).toHaveAccessibleName(/#vault$/);
  await expect(page.getByTestId("thread-drawer")).toHaveCount(0);
});

test("[control:chat-new-route-back] a step back to the older chat shows it, also when the router does not know the route of the pressed link yet", async ({
  page,
  board,
}) => {
  const directId = field(
    await board.alice.api("direct-messages", {
      participantIds: [board.bob.id],
    }),
    "conversationId",
  );
  await board.alice.login(page);
  const root = `/w/${board.slug}`;
  const directPath = `${root}/dm/${directId}`;
  const textField = page.getByRole("textbox", {
    name: /^(Message|Write in) /,
  });
  await page.goto(`${webOrigin}${directPath}`);
  await expect(textField).toHaveAccessibleName(/Bob/);
  await page.getByRole("link", { name: "general" }).first().click();
  await expect(textField).toHaveAccessibleName(/#general$/);
  const held = await holdPageData(page, directPath);
  await page.route(
    ({ pathname, searchParams }) =>
      pathname === directPath && searchParams.has("_rsc"),
    async (route) => {
      const headers = route.request().headers();
      if (
        headers["next-router-prefetch"] !== undefined ||
        headers["next-router-segment-prefetch"] !== undefined
      )
        await route.abort();
      else await route.fallback();
    },
  );
  await page.reload();
  await expect(textField).toHaveAccessibleName(/#general$/);
  await page.locator(`a[href="${directPath}"]`).first().click();
  await held.asked;
  await page.goBack();
  await expect(page).toHaveURL(`${webOrigin}${directPath}`);
  await held.letGo();
  await expect(textField).toHaveAccessibleName(/Bob/);
});
