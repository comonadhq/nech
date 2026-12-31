import { createHmac } from "node:crypto";
import { expect } from "@playwright/test";
import { parseDeliveryList } from "../src/lib/channel-sync";
import { assertZeroAxeViolations, choose, test } from "./support/harness";
import { addAi, joinGeneral, say } from "./support/ai";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:sync-composer] decide what leaves a channel in ${theme} at ${width}`, async ({
      board,
      page,
    }) => {
      const phone = width === 390;
      await page.setViewportSize({ width, height: phone ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      const agent = await addAi(board, "Florist", board.bob.id);
      await joinGeneral(board, agent);
      await board.bob.message(
        "Can the florist bring the table flowers before lunch?",
      );
      await board.alice.login(page);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const composer = page.getByTestId("composer-area");
      const note = composer.getByRole("checkbox", {
        name: "Keep in Nech only",
      });
      const dialog = page.getByRole("dialog");
      const check = async (label: string) => {
        await assertZeroAxeViolations(page, label);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          await ((await dialog.isVisible()) ? dialog : composer).evaluate(
            (el) => el.scrollWidth <= el.clientWidth,
          ),
        ).toBe(true);
      };
      const open = async () => {
        await page
          .locator("main")
          .getByRole("button", { name: "More", exact: true })
          .click();
        await page.getByRole("menuitem", { name: "Channel sync" }).click();
      };
      await expect(note).toHaveCount(0);
      await open();
      await button("Add destination").click();
      const [provider, target] = phone
        ? ["Slack", "C0123456789"]
        : theme === "dark"
          ? ["GitHub", "acme/app#42"]
          : ["Linear", "ENG-12"];
      if (provider !== "Slack") await choose(page, "Provider", provider);
      await page.getByLabel("Display name").fill("Wedding orders");
      await page.getByLabel("Destination", { exact: true }).fill(target);
      await expect(
        dialog.getByText("Hold AI posts for approval"),
      ).toBeVisible();
      await check("New destination");
      await button("Save destination").click();
      await expect(dialog.getByText(target, { exact: true })).toBeVisible();
      await button("Credentials").click();
      const signingSecret = crypto.randomUUID();
      for (const name of ["API token", "Webhook signing secret"]) {
        const secret =
          name === "API token" ? crypto.randomUUID() : signingSecret;
        const input = page.getByLabel(name, { exact: true });
        await input.fill(secret);
        const saved = page.waitForResponse((res) =>
          res.url().endsWith("/credentials"),
        );
        await button(
          "Save " + name.toLowerCase().replace("api", "API"),
        ).click();
        await expect(input).toHaveValue("");
        const response = await saved;
        expect(response.ok()).toBe(true);
        expect(response.headers()["cache-control"]).toContain("no-store");
        expect(await response.text()).not.toContain(secret);
        expect(await page.content()).not.toContain(secret);
      }
      const webhook = dialog.getByText(/\/v1\/channel-syncs\/.*\/webhook/);
      await expect(webhook).toBeVisible();
      const webhookUrl = await webhook.innerText();
      await check("Credentials");
      await button("Close").click();
      await note.click();
      const privateText = "Check our budget before we confirm the order.";
      await composer.locator("textarea").fill(privateText);
      await expect(button("Schedule")).toHaveCount(0);
      const sent = page.waitForRequest(
        (req) => req.method() === "POST" && req.url().endsWith("/messages"),
      );
      await button("Send message").click();
      expect((await sent).postDataJSON()).toMatchObject({
        syncExternal: false,
      });
      await expect(note).not.toBeChecked();
      const messages = page.getByTestId("message-item");
      const label = page.getByText("Nech only", { exact: true });
      const privateLabel = messages
        .filter({ hasText: privateText })
        .locator(label);
      await expect(privateLabel).toBeVisible();
      const title = "Can we deliver the flowers on Friday?";
      const checkImport = async () => {
        const imported = messages.filter({ hasText: title });
        await expect(imported).toBeVisible();
        await expect(imported.locator(label)).toHaveCount(0);
      };
      if (provider === "Linear") {
        const body = JSON.stringify({
          type: "Issue",
          action: "create",
          data: { id: crypto.randomUUID(), identifier: target, title },
        });
        const response = await page.request.post(webhookUrl, {
          data: body,
          headers: {
            "Content-Type": "application/json",
            "Linear-Signature": createHmac("sha256", signingSecret)
              .update(body)
              .digest("hex"),
          },
        });
        expect(response.status()).toBe(200);
        await checkImport();
      }
      const first = "The flowers can arrive at 10 on Friday morning.";
      await say(agent, board.general, first);
      await button("1 AI message waiting to share").click();
      await expect(composer.getByText(first)).toBeVisible();
      await expect(composer.getByText(/Florist/)).toBeVisible();
      await expect(composer.getByText(target, { exact: false })).toBeVisible();
      await check("Approval");
      if (process.env.NECH_SYNC_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_SYNC_PICTURES}/${phone ? "phone" : "desktop"}-${theme}.png`,
        });
      await button("Approve & share").click();
      await expect(button("1 AI message waiting to share")).toHaveCount(0);
      await say(
        agent,
        board.general,
        "We can use the remaining flowers for the reception.",
      );
      await expect(button("1 AI message waiting to share")).toBeVisible();
      await open();
      await button("Deliveries").click();
      await expect(dialog.getByText("Waiting for approval")).toBeVisible();
      await dialog.getByRole("button", { name: "Keep in Nech only" }).click();
      await expect(dialog.getByText("Skipped")).toBeVisible();
      await expect(dialog.getByText("Queued")).toBeVisible();
      const older = button("Load older deliveries");
      await expect(older).toHaveCount(0);
      await check("Delivery history");
      await button("Destinations").click();
      const history = parseDeliveryList(
        await board.alice.api("channel-syncs/deliveries"),
      );
      const [latest, previous] = history?.items ?? [];
      if (!latest || !previous) throw new Error("Expected both deliveries");
      const full = Array.from({ length: 99 }, () => ({
        ...latest,
        id: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        status: "sent",
      }));
      const release = Promise.withResolvers<void>();
      const offsets: string[] = [];
      const deliveryPath = "**/channel-syncs/deliveries?**";
      await page.route(deliveryPath, async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.has("status")) return route.continue();
        expect(params.get("syncId")).toBe(latest.syncId);
        const offset = params.get("offset") ?? "0";
        if (offset === "0")
          return route.fulfill({ json: { items: [latest, ...full] } });
        offsets.push(offset);
        if (offsets.length === 1) {
          await release.promise;
          return route.fulfill({ status: 503 });
        }
        const response = await route.fetch();
        expect(await response.json()).toEqual({ items: [] });
        return route.fulfill({ json: { items: [full.at(-1), previous] } });
      });
      await button("Deliveries").click();
      const rows = dialog.getByRole("listitem");
      await expect(rows).toHaveCount(100);
      await expect(older).toBeVisible();
      await older.click();
      try {
        await expect(button("Loading older deliveries…")).toBeDisabled();
      } finally {
        release.resolve();
      }
      await expect(dialog.getByRole("alert")).toContainText(
        "Nech could not load older deliveries.",
      );
      await expect(rows).toHaveCount(100);
      await check("Delivery history retry");
      await button("Try again").click();
      await expect(rows).toHaveCount(101);
      await expect(rows.first()).toContainText("Skipped");
      await expect(rows.last()).toContainText("Queued");
      expect(offsets).toEqual(["100", "100"]);
      await expect(older).toHaveCount(0);
      await check("Older deliveries");
      await page.unroute(deliveryPath);
      await button("Destinations").click();
      await choose(page, "AI messages", "Keep AI posts in Nech");
      await expect(
        dialog.getByRole("combobox", { name: "AI messages" }),
      ).toHaveText("Keep AI posts in Nech");
      await button("Pause").click();
      await expect(dialog.getByText("Paused")).toBeVisible();
      await expect(note).toHaveCount(0);
      await button("Resume").click();
      await expect(dialog.getByText("Active")).toBeVisible();
      await button("Disable").click();
      await button("Disable destination").click();
      await expect(dialog.getByText("Disabled")).toBeVisible();
      await expect(button("Credentials")).toHaveCount(0);
      await button("Close").click();
      await expect(button("1 AI message waiting to share")).toHaveCount(0);
      if (provider === "Linear") {
        await board.alice.api("channel-syncs", {
          conversationId: board.general,
          provider: "slack",
          targetRef: "C0123456789",
          displayName: "Orders",
        });
        await page.reload();
        await expect(privateLabel).toBeVisible();
        await checkImport();
      }
    });
  }
}

test("[control:sync-owner] the person who owns an AI can decide only for that AI and cannot change destinations", async ({
  board,
  page,
}) => {
  const own = await addAi(board, "Florist", board.bob.id);
  const other = await addAi(board, "Caterer", board.alice.id);
  await joinGeneral(board, own, other);
  await board.alice.api("channel-syncs", {
    conversationId: board.general,
    provider: "slack",
    targetRef: "C0123456789",
    displayName: "Wedding orders",
  });
  await say(own, board.general, "The flowers arrive on Friday.");
  await say(other, board.general, "The cake arrives on Saturday.");
  await board.bob.login(page);
  await page
    .locator("main")
    .getByRole("button", { name: "More", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Channel sync" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Wedding orders")).toBeVisible();
  for (const name of ["Credentials", "Add destination", "Pause", "Disable"])
    await expect(dialog.getByRole("button", { name })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  const composer = page.getByTestId("composer-area");
  await composer
    .getByRole("button", { name: "1 AI message waiting to share" })
    .click();
  await expect(
    composer.getByText("The flowers arrive on Friday."),
  ).toBeVisible();
  await expect(composer.getByText("The cake arrives on Saturday.")).toHaveCount(
    0,
  );
  await composer.getByRole("button", { name: "Keep in Nech only" }).click();
  await expect(composer.getByText(/waiting to share/)).toHaveCount(0);
});
