import { expect } from "@playwright/test";
import { test, assertZeroAxeViolations } from "./support/harness";
test("[control:b16-quick-switcher] cancels short, closed and superseded queries and opens distinct hits and full search", async ({
  board,
  page,
}) => {
  const { alice, bob, general } = board;
  await alice.api("direct-messages", { participantIds: [bob.id] });
  const root = await alice.message("Root note");
  const first = await bob.message("Alpha details", general, root);
  const second = await alice.message("Alpha followup", general, root);
  await alice.write("memories", {
    scope: "personal",
    kind: "fact",
    title: "Alpha notes",
    requestedStatus: "active",
  });
  await alice.login(page);
  const paths: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.searchParams.get("limit") === "5")
      paths.push(
        url.searchParams.get("query") ?? url.searchParams.get("text") ?? "",
      );
  });
  const input = page.getByLabel("Quick switcher");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeVisible();
  const dialog = page.getByRole("dialog");
  for (const label of ["Channels", "Direct messages", "Views"])
    await expect(dialog.getByText(label, { exact: true })).toBeVisible();
  await input.fill("closed");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /Quick switch/ }).click();
  await expect(input).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await input.fill("🦊");
  await page.clock.runFor(250);
  expect(paths).toEqual([]);
  await input.fill("Alpha");
  await page.clock.runFor(199);
  expect(paths).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => paths.length).toBe(3);
  await input.fill("A");
  await expect(dialog.locator("[data-key^='message:']")).toHaveCount(0);
  await input.fill("different");
  await page.clock.runFor(200);
  await expect.poll(() => paths.length).toBe(6);
  await input.fill("Alpha");
  await page.clock.runFor(200);
  await page.clock.resume();
  await expect
    .poll(() => paths)
    .toEqual([
      "Alpha",
      "Alpha",
      "Alpha",
      "different",
      "different",
      "different",
      "Alpha",
      "Alpha",
      "Alpha",
    ]);
  const key = (id: string) =>
    dialog.locator(
      '[data-key="message:' + general + ":" + root + ":" + id + '"]',
    );
  await expect(key(first)).toContainText("Alpha details");
  await expect(key(second)).toContainText("Alpha followup");
  await expect(dialog.locator('[data-key^="agent:"]')).toContainText(
    "Alpha Bot",
  );
  await expect(dialog.locator('[data-key^="memory:"]')).toContainText(
    "Alpha notes",
  );
  await assertZeroAxeViolations(page, "Quick switcher results");
  await key(second).click();
  await expect(page).toHaveURL(
    board.url + "channels/general?thread=" + root + "&message=" + second,
  );
  await expect(
    page.getByTestId("thread-drawer").getByText("Alpha followup"),
  ).toBeVisible();
  await page.getByRole("button", { name: /Quick switch/ }).click();
  await input.fill("Alpha");
  await dialog.getByText(/Search messages for/).click();
  await expect(page.getByLabel("Search query")).toHaveValue("Alpha");
  await assertZeroAxeViolations(page, "Full message search");
});
