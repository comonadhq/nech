import { expect, type Locator } from "@playwright/test";
import { requestApproval, test, webOrigin } from "./support/harness";

const heightOf = async (part: Locator): Promise<number | undefined> =>
  (await part.boundingBox())?.height;

for (const { device, use, button, foot } of [
  {
    device: "a phone",
    use: {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    },
    button: 44,
    foot: 56,
  },
  {
    device: "a tablet with a finger",
    use: {
      viewport: { width: 1_180, height: 820 },
      hasTouch: true,
      isMobile: true,
    },
    button: 44,
    foot: 56,
  },
  {
    device: "a desktop with a mouse",
    use: { viewport: { width: 1_440, height: 900 } },
    button: 40,
    foot: 52,
  },
])
  test.describe(device, () => {
    test.use(use);
    test(`[control:main-button-size] on ${device} the main button is ${button} px high, and it makes the foot of an open item ${foot} px high`, async ({
      page,
      board,
    }) => {
      await page.goto(`${webOrigin}/login`);
      expect(
        await heightOf(page.locator("form").getByRole("button").last()),
      ).toBe(button);
      await requestApproval(board, {
        action: "deploy.production",
        reason: "All checks passed",
        consequences: "Customers get the new version.",
        parameters: { target: "production" },
      });
      await board.alice.login(page);
      await page.goto(`${webOrigin}/w/${board.slug}`);
      await page.getByTestId("report-row").first().click();
      const footOfItem = page.locator("[data-slot=side-pane-foot]");
      for (const name of ["Approve deploy.production", "Decline"])
        expect(
          await heightOf(footOfItem.getByRole("button", { name, exact: true })),
        ).toBe(button);
      expect(await heightOf(footOfItem)).toBe(foot);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
    });
  });
