import { expect } from "@playwright/test";
import { test } from "./support/harness";

declare global {
  interface Window {
    readonly next?: {
      readonly router?: {
        readonly push: (address: string) => void;
        readonly refresh: () => void;
      };
    };
  }
}

test("[control:page-title-stays] a page keeps its title when a refresh and a move to a different page meet", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  await page.goto(`${board.url}channels/general`);
  await expect(
    page.getByRole("textbox", { name: "Message #general" }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Nech");

  const titles = await page.evaluate(async (home) => {
    const router = window.next?.router;
    if (router === undefined) return ["no router"];
    const seen = new Set([document.title]);
    const observer = new MutationObserver(() => seen.add(document.title));
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    const wait = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    for (let round = 0; round < 20; round += 1) {
      router.refresh();
      await wait(15 * (round % 4));
      router.push(round % 2 === 0 ? home : `${home}channels/general`);
      await wait(400);
    }
    observer.disconnect();
    return [...seen];
  }, board.url);

  expect(titles).toEqual(["Nech"]);
});
