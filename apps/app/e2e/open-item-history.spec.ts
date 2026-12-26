import { expect, type Page } from "@playwright/test";
import {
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
