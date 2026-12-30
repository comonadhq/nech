import { expect, type Locator, type Page } from "@playwright/test";
import { addAi, openDm } from "./support/ai";
import { addChannel, openDirect, sumOfBadges } from "./support/chats";
import {
  assertZeroAxeViolations,
  choose,
  holdPageData,
  leaveBeforeSessionEnds,
  PLACE_IS_STEADY_MS,
  requestApproval,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { seedPerson } from "./support/people";
import {
  backToChats,
  expectSafeControls,
  listPlace,
  menuButton,
  menuOf,
  moreTab,
  PHONE,
  setSafeArea,
  tab,
  tabs,
} from "./support/phone";

const PAGES = [
  ["Home", "", "Home"],
  ["Chats", "/chats", "Chats"],
  ["Work", "/work", "Work"],
  ["People and AI", "/agents", "People and AI"],
] as const;

const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

const pane = (page: Page) => page.locator("[data-slot=side-pane]");

async function giveWork(board: Board, count: number): Promise<void> {
  for (let place = 1; place <= count; place += 1)
    await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title: `Task ${place}`,
      body: "Please do this before Friday.",
    });
}

async function startOnHome(page: Page, board: Board): Promise<void> {
  await board.alice.login(page, "work");
  await tab(page, "Home").click();
  await expect(title(page, "Home")).toBeVisible();
}

async function pressTwiceAtTheTabs(page: Page, button: Locator) {
  const box = await button.boundingBox();
  if (box === null) throw new Error("Expected the button");
  const place = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.click(...place);
  await tabs(page).waitFor();
  const isOnTab = await page.evaluate(
    ([x, y]) =>
      document
        .elementFromPoint(x ?? 0, y ?? 0)
        ?.closest("[data-slot=shell-tabs]") !== null,
    place,
  );
  expect(isOnTab).toBe(true);
  await page.mouse.click(...place);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
}

test.use({ viewport: PHONE });

test("[control:phone-tabs] five tabs stand at the lower edge of the four main pages, and each page is one press away", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "work");
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, path, heading] of PAGES) {
      await tab(page, name).click();
      await page.waitForURL(`${webOrigin}/w/${board.slug}${path}`);
      await expect(title(page, heading)).toBeFocused();
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(tabs(page).locator("[aria-current=page]")).toHaveCount(1);
      await expect(tabs(page).locator("a, button")).toHaveText([
        "Home",
        "Chats",
        "Work",
        "People and AI",
        "More pages",
      ]);
      expect(
        await tabs(page)
          .locator("a, button")
          .evaluateAll((all) =>
            all.map((control) => {
              const label = control.lastElementChild;
              if (label === null) return null;
              return [
                [...label.childNodes].at(0)?.textContent,
                label.getBoundingClientRect().width <=
                  control.getBoundingClientRect().width - 4,
              ];
            }),
          ),
      ).toEqual(
        ["Home", "Chats", "Work", "People", "More"].map((word) => [word, true]),
      );
      expect(await tabs(page).boundingBox()).toEqual({
        x: 0,
        y: 792,
        width,
        height: 52,
      });
      expect(
        await page.evaluate(() => {
          const { documentElement: root } = document;
          return {
            lowerEdge: document.querySelector("main")?.getBoundingClientRect()
              .bottom,
            down: root.scrollHeight - innerHeight,
            sideways: root.scrollWidth - innerWidth,
          };
        }),
      ).toEqual({ lowerEdge: 792, down: 0, sideways: 0 });
    }
  }
  await assertZeroAxeViolations(page, "the tabs in the light theme");
  await page.emulateMedia({ colorScheme: "dark" });
  await assertZeroAxeViolations(page, "the tabs in the dark theme");
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(tabs(page)).toBeHidden();
  await leaveBeforeSessionEnds(page);
});

test("[control:phone-tabs-more] More opens the menu with all other pages, and no chat stands there", async ({
  page,
  board,
}) => {
  await startOnHome(page, board);
  await moreTab(page).click();
  const menu = menuOf(page);
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("link")).toHaveText([
    "Home",
    "Chats",
    "Work",
    "People and AI",
    "Library",
    "Settings",
  ]);
  await expect(menu).not.toContainText("general");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(moreTab(page)).toBeFocused();
  await moreTab(page).press("Enter");
  await menu.getByRole("link", { name: "Work", exact: true }).press("Enter");
  await expect(title(page, "Work")).toBeFocused();
  await moreTab(page).press("Enter");
  await menu.getByRole("link", { name: "Library", exact: true }).press("Enter");
  await page.waitForURL(`${webOrigin}/w/${board.slug}/memory`);
  await expect(tabs(page)).toBeHidden();
  await expect(menuButton(page)).toBeVisible();
});

test("[control:phone-tabs-numbers] a tab shows what waits for the person, also from a different page", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  const office = await addChannel(board, "office");
  const direct = await openDirect(bob.api, alice.id);
  await alice.login(page, "work");
  await expect(tab(page, "Chats")).toHaveAccessibleName("Chats");
  const mention = (conversationId: string) =>
    bob.write("messages", {
      conversationId,
      blocks: [{ type: "text", text: "@alice please look." }],
      mentionParticipantIds: [alice.id],
    });
  await mention(office);
  await mention(direct);
  await expect(tab(page, "Chats")).toHaveAccessibleName(
    "Chats , 1 mention and 1 new direct message",
  );
  await expect(tab(page, "Chats")).toHaveText(/^2Chats/u);
  await requestApproval(board, {
    action: "mail.send",
    reason: "The offer is ready",
    consequences: "The customer gets a mail.",
    parameters: { target: "offer" },
  });
  await tab(page, "Home").click();
  await expect(tab(page, "Home")).toHaveAccessibleName("Home , 1 needs you");

  await tab(page, "Chats").click();
  await expect.poll(() => sumOfBadges(page)).toBe(3);
  await expect(tab(page, "Chats")).toHaveText(/^3Chats/u);
  const saved = page.waitForResponse(/\/conversations\/read$/u);
  await page.getByRole("link", { name: /^office/u }).click();
  await saved;
  await backToChats(page).click();
  await expect(tab(page, "Chats")).toHaveText(/^2Chats/u);
  await expect.poll(() => sumOfBadges(page)).toBe(2);
});

test("[control:phone-tabs-away] no tab stands below an open item or below a chat", async ({
  page,
  board,
}) => {
  await giveWork(board, 14);
  await board.alice.login(page, "work");
  await page.getByRole("link", { name: /^Task 1 ,/u }).waitFor();
  const list = page.locator("[data-slot=list-scroller]");
  await list.evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
  const before = await listPlace(page);
  expect(before).toBeGreaterThan(0);
  const row = page.getByRole("link", { name: /^Task 8 ,/u });
  const top = (await row.boundingBox())?.y;
  await row.click();
  await expect(pane(page)).toBeVisible();
  await expect(tabs(page)).toBeHidden();
  const box = await pane(page).boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBe(844);

  await pane(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(tabs(page)).toBeVisible();
  expect(await listPlace(page)).toBe(before);
  expect((await row.boundingBox())?.y).toBe(top);

  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await row.click();
  await expect(tabs(page)).toBeHidden();
  await page.setViewportSize({ width: 700, height: 844 });
  await expect(tabs(page)).toBeVisible();
  await expect(pane(page)).toBeVisible();
  await page.setViewportSize(PHONE);

  await page.goto(`${webOrigin}/w/${board.slug}/channels/general`);
  await expect(backToChats(page)).toBeVisible();
  await expect(tabs(page)).toBeHidden();
});

test("[control:phone-tabs-late] a second press at the place of a decision or of Discard opens no tab", async ({
  page,
  board,
}) => {
  await requestApproval(board, {
    action: "mail.send",
    reason: "The offer is ready",
    consequences: "The customer gets a mail.",
    parameters: { target: "offer" },
  });
  await startOnHome(page, board);
  const home = `${webOrigin}/w/${board.slug}`;
  await page.getByTestId("report-row").first().click();
  const approve = pane(page).getByRole("button", {
    name: "Approve mail.send",
  });
  await expect(approve).toBeEnabled();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await pressTwiceAtTheTabs(page, approve);
  await expect(page).toHaveURL(home);

  await page.setViewportSize({ width: 520, height: 844 });
  await tab(page, "Work").click();
  await page.getByRole("button", { name: "New request" }).first().click();
  const task = page.getByLabel("Task", { exact: true });
  await task.fill("Count the chairs");
  const discard = pane(page).getByRole("button", { name: "Discard" });
  await expect(discard).toBeEnabled();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await pressTwiceAtTheTabs(page, discard);
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect(task).toHaveValue("Count the chairs");
});

test("[control:phone-tabs-same] a press on the tab of the present page goes to the top of its list, and closes nothing", async ({
  page,
  board,
}) => {
  await giveWork(board, 24);
  await board.alice.login(page, "work");
  await page.setViewportSize({ width: 700, height: 700 });
  await page.getByRole("button", { name: "New request" }).click();
  await page.getByLabel("Task", { exact: true }).fill("Count the chairs");
  const address = page.url();
  const list = page.locator("[data-slot=list-scroller]");
  await list.evaluate((node) => node.scrollTo({ top: 300 }));
  await expect.poll(() => listPlace(page)).toBe(300);
  await tab(page, "Work").click();
  await expect.poll(() => listPlace(page)).toBe(0);
  await expect(page.getByLabel("Task", { exact: true })).toHaveValue(
    "Count the chairs",
  );
  expect(page.url()).toBe(address);

  await page.goto(`${webOrigin}/w/${board.slug}/work?view=board`);
  await page.setViewportSize({ width: 700, height: 500 });
  const columns = page.locator("[data-slot=board]");
  await expect(columns).toBeVisible();
  await columns.evaluate((node) => node.scrollTo({ top: 200 }));
  await expect
    .poll(() => columns.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  await tab(page, "Work").click();
  await expect.poll(() => columns.evaluate((node) => node.scrollTop)).toBe(0);
  await expect(page).toHaveURL(/view=board/u);
});

test("[control:phone-tabs-last] the last press wins while a different page still loads", async ({
  page,
  board,
}) => {
  await startOnHome(page, board);
  await expect(title(page, "Home")).toBeVisible();
  const work = await holdPageData(page, `/w/${board.slug}/work`);
  await tab(page, "Work").click();
  await work.asked;
  await tab(page, "Home").click();
  await work.letGo();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(page).toHaveURL(`${webOrigin}/w/${board.slug}`);
  await expect(title(page, "Home")).toBeVisible();
});

test("[control:phone-tabs-way-out] each page of a phone has the tabs, the menu button or Back, and only one of them", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const codex = await addAi(board, "Codex", board.bob.id);
  const talk = await openDm(claude, codex);
  await startOnHome(page, board);
  const ways = [
    ["tabs", tabs(page)],
    ["menu", menuButton(page)],
    ["chats", backToChats(page)],
  ] as const;
  const wayOutOf = async (path: string, way: string) => {
    await page.goto(`${webOrigin}/w/${board.slug}${path}`);
    for (const [name, control] of ways)
      await expect(control, `${name} on ${path}`).toHaveCount(
        name === way ? 1 : 0,
      );
  };
  for (const path of ["", "/chats", "/work", "/work?view=approvals", "/agents"])
    await wayOutOf(path, "tabs");
  for (const path of [
    "/memory",
    "/knowledge",
    "/artefacts",
    "/settings",
    "/governance",
    "/adapters",
    "/billing",
    "/activity",
    "/connections",
    "/communications",
  ])
    await wayOutOf(path, "menu");
  for (const path of ["/channels/general", `/communications/${talk}`])
    await wayOutOf(path, "chats");
  await board.sql`delete from public.conversation_members where workspace_id = ${board.id} and participant_id = ${board.alice.id}`;
  await wayOutOf("?channel=general", "chats");
  await page.getByRole("link", { name: "Open Chats" }).click();
  await page.waitForURL(`${webOrigin}/w/${board.slug}/chats`);
});

test("[control:phone-tabs-toast] a message about a text that did not go out stands above the tabs", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "channels/general");
  const goOn = Promise.withResolvers<void>();
  await page.route(/\/messages$/u, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await goOn.promise;
    await route.fulfill({ status: 503, json: { error: { message: "No" } } });
  });
  await page
    .getByRole("textbox", { name: "Message #general" })
    .fill("Please book the van.");
  await page.getByRole("button", { name: "Send message" }).click();
  await backToChats(page).click();
  await expect(tabs(page)).toBeVisible();
  goOn.resolve();
  const toast = page.locator("[data-slot=toast]").filter({ visible: true });
  await expect(toast).toContainText("general");
  await expect
    .poll(async () => {
      const box = await toast.boundingBox();
      return box === null ? null : Math.round(box.y + box.height);
    })
    .toBeLessThanOrEqual(792 - 8);
  await setSafeArea(page);
  await expect(page.locator("[data-slot=toast-region]")).toHaveCSS(
    "bottom",
    "102px",
  );
  expect(
    await toast.evaluate((node) => node.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(758);
  await setSafeArea(page, "landscape");
  await expect(page.locator("[data-slot=toast-region]")).toHaveCSS(
    "bottom",
    "50px",
  );
  await expectSafeControls(toast);
  await setSafeArea(page);
  await tab(page, "Work").click();
  await expect(title(page, "Work")).toBeVisible();
});

test("[control:phone-tabs-low] a low window has the menu button in place of the tabs, and a press after a search opens the last row", async ({
  page,
  board,
}) => {
  for (let place = 10; place < 20; place += 1)
    await seedPerson(board, `Person ${place}`);
  await board.alice.login(page, "agents");
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(tabs(page)).toBeHidden();
  await expect(menuButton(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.querySelector("main")?.getBoundingClientRect().bottom,
    ),
  ).toBe(360);
  const search = page.getByRole("searchbox", { name: "Who knows about" });
  await search.focus();
  const low = page.getByRole("link", { name: "Person 13" });
  await low.evaluate((row) => {
    const scroller = row.closest("[data-slot=list-scroller]");
    if (scroller !== null)
      scroller.scrollTop += row.getBoundingClientRect().bottom - 350;
  });
  const box = await low.boundingBox();
  if (box === null) throw new Error("Expected the row");
  expect(box.y).toBeGreaterThan(308);
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();
  await expect(page).toHaveURL(/participantId=/u);
  await page.setViewportSize({ width: 640, height: 480 });
  await expect(tabs(page)).toBeVisible();
  await expect(menuButton(page)).toBeHidden();
});

test("[control:phone-tabs-height] only the height of the window decides between the tabs and the menu button", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "agents");
  for (const [width, height, hasTabs] of [
    [320, 640, true],
    [390, 664, true],
    [390, 480, true],
    [320, 480, true],
    [390, 479, false],
    [320, 479, false],
    [667, 480, true],
    [667, 375, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    const [shown, hidden] = hasTabs
      ? [tabs(page), menuButton(page)]
      : [menuButton(page), tabs(page)];
    await expect(shown, `${width} x ${height}`).toBeVisible();
    await expect(hidden, `${width} x ${height}`).toBeHidden();
  }
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(
    page.getByRole("navigation", { name: "Workspace navigation" }),
  ).toBeVisible();
  await expect(tabs(page)).toBeHidden();
  await expect(menuButton(page)).toBeHidden();
});

test("[control:phone-tabs-turn] a phone on its side has the menu button with a number, and a turn back brings the tabs with the page, the filter and a typed text", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  await seedPerson(board, "Dana Driver");
  await alice.login(page, "agents");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await choose(page, "Show", "Wrote in the last 15 minutes");
  await page.keyboard.press("Escape");
  const search = page.getByRole("searchbox", { name: "Who knows about" });
  await page.getByRole("button", { name: "Who knows about" }).click();
  await search.fill("van");
  const filter = page.getByRole("button", {
    name: "Remove the filter Wrote in the last 15 minutes",
  });
  await expect(filter).toBeVisible();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const address = page.url();
  const same = async () => {
    await expect(title(page, "People and AI")).toBeVisible();
    await expect(filter).toBeVisible();
    await expect(search).toHaveValue("van");
    expect(page.url()).toBe(address);
  };

  await page.setViewportSize({ width: 667, height: 375 });
  await expect(menuButton(page)).toHaveAccessibleName("Open navigation");
  await same();
  await bob.write("messages", {
    conversationId: board.general,
    blocks: [{ type: "text", text: "@alice please look." }],
    mentionParticipantIds: [alice.id],
  });
  await expect(menuButton(page)).toHaveAccessibleName(
    "Open navigation, 1 mention",
  );
  await expect(menuButton(page)).toHaveText(/^1/u);
  await assertZeroAxeViolations(page, "the menu button with a number");

  await page.setViewportSize(PHONE);
  await expect(menuButton(page)).toBeHidden();
  await expect(tab(page, "Chats")).toHaveText(/^1Chats/u);
  await same();

  await page.setViewportSize({ width: 667, height: 375 });
  await menuButton(page).click();
  await expect(
    menuOf(page).getByRole("link", { name: /^Chats/u }),
  ).toContainText("1");
});

test("[control:phone-turn-text] a text that a person types stays when the phone turns two times", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "work?new=request");
  const task = page.getByLabel("Task", { exact: true });
  await task.fill("Ask for the price of the van");
  for (const size of [{ width: 667, height: 375 }, PHONE]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    await expect(task).toBeVisible();
    await expect(task).toHaveValue("Ask for the price of the van");
  }
});

test("[control:menu-number] the menu button shows the sum of Home and Chats where no tab stands, and nothing when both are zero", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  const offer = await requestApproval(board, {
    action: "mail.send",
    reason: "The offer is ready",
    consequences: "The customer gets a mail.",
    parameters: { target: "offer" },
  });
  await alice.login(page, "memory");
  await expect(menuButton(page)).toHaveAccessibleName(
    "Open navigation, 1 needs you, 1 mention",
  );
  await expect(menuButton(page)).toHaveText(/^2/u);
  const conversationId = await openDirect(bob.api, alice.id);
  await bob.write("messages", {
    conversationId,
    blocks: [{ type: "text", text: "The van is here." }],
  });
  const words =
    "Open navigation, 1 needs you, 1 mention and 1 new direct message";
  await expect(menuButton(page)).toHaveAccessibleName(words);
  await assertZeroAxeViolations(page, "the menu button of the Library");
  await page.setViewportSize({ width: 667, height: 375 });
  for (const path of ["", "/work"]) {
    await page.goto(`${webOrigin}/w/${board.slug}${path}`);
    await expect(menuButton(page)).toHaveAccessibleName(words);
    await expect(menuButton(page)).toHaveText(/^3/u);
  }
  await assertZeroAxeViolations(page, "the menu button in a low window");

  for (const chat of [conversationId, board.general])
    await alice.api("conversations/read", { conversationId: chat });
  await alice.write("approvals/decide", {
    approvalId: offer.id,
    decision: "approve",
  });
  await page.reload();
  await expect(menuButton(page)).toHaveAccessibleName("Open navigation");
  await expect(page.getByTestId("menu-count")).toHaveCount(0);
});

test("[control:phone-safe-tabs] the tabs and the actions of an open item clear the phone edges", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "work");
  await setSafeArea(page);
  await expect(tabs(page)).toBeVisible();
  expect(await tabs(page).boundingBox()).toEqual({
    x: 0,
    y: 758,
    width: 390,
    height: 86,
  });
  const controls = tabs(page).locator("a, button");
  await expect(controls).toHaveCount(5);
  await expect(controls.first()).toHaveCSS("height", "52px");
  await expectSafeControls(controls);
  await expectSafeControls(title(page, "Work"));
  await expect(page.locator("meta[name=viewport]")).toHaveAttribute(
    "content",
    /viewport-fit=cover/u,
  );
  await assertZeroAxeViolations(page, "Work above the home indicator");
  await moreTab(page).click();
  await assertZeroAxeViolations(page, "navigation in the safe area");
  await expectSafeControls(menuOf(page).getByTestId("mobile-nav-close"));
  await expectSafeControls(menuOf(page).getByRole("button").last());
  await page.keyboard.press("Escape");
  await expect(menuOf(page)).toBeHidden();
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByLabel("Task", { exact: true }).fill("Book the van");
  await expect(tabs(page)).toBeHidden();
  const foot = pane(page).locator("[data-slot=side-pane-foot] button");
  await expectSafeControls(foot);
  await assertZeroAxeViolations(page, "an open item above the home indicator");
  await setSafeArea(page, "landscape");
  await pane(page).evaluate((item) =>
    item.scrollTo({ top: item.scrollHeight }),
  );
  await expectSafeControls(foot);
  await expectSafeControls(
    page.getByRole("navigation", { name: "Workspace navigation" }),
  );
  await assertZeroAxeViolations(page, "an open item in landscape");
});
