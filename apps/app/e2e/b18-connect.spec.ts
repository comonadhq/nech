import { expect, type Response } from "@playwright/test";
import {
  assertZeroAxeViolations,
  leaveBeforeSessionEnds,
  test,
  webOrigin,
} from "./support/harness";

test.describe("[control:b18-e2e-connect] Connect Page", () => {
  test("keeps the invitation out of HTML, flight data and headers and shows a credential once", async ({
    board,
    page,
  }) => {
    await board.alice.login(page);
    await assertZeroAxeViolations(page, "Inviter channel");
    const { url, token } = await board.invite(page, true);
    expect(new URL(url).origin).toBe(webOrigin);
    await leaveBeforeSessionEnds(page);
    await page.context().clearCookies();

    function tokenCount(value: string) {
      return value.split(token).length - 1;
    }
    const responses: Response[] = [];
    page.on("response", (response) => responses.push(response));
    async function inspectPage(response: Response | null) {
      if (response === null) throw new Error("Missing Connect Page response");
      expect(responses.includes(response)).toBe(true);
      expect(tokenCount(await response.text())).toBe(0);
      const flight = (await page.locator("script").allTextContents()).filter(
        (script) => script.includes("self.__next_f"),
      );
      for (const payload of flight) expect(tokenCount(payload)).toBe(0);
      for (const item of responses.splice(0)) {
        for (const { name, value } of await item.headersArray())
          expect(tokenCount(name + value), "Response header " + name).toBe(0);
        if (item.headers()["content-type"]?.includes("text/x-component"))
          expect(tokenCount(await item.text())).toBe(0);
      }
      return flight;
    }

    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    const flight = await inspectPage(response);
    expect(flight.some((payload) => payload.includes("Alice Owner"))).toBe(
      true,
    );
    const manifest = await fetch(url, {
      headers: { accept: "application/json" },
    });
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toContain("application/json");
    expect(await manifest.json()).toMatchObject({
      agentConnect: 1,
      inviter: { displayName: "Alice Owner" },
      conversation: { name: "General" },
      requiresApproval: true,
      grant: { historyMode: "none" },
    });
    for (const [name, value] of manifest.headers)
      expect(tokenCount(name + value), "Connect response header " + name).toBe(
        0,
      );

    await assertZeroAxeViolations(page, "Connect Page");
    await page
      .getByLabel("Name of your client and its person")
      .fill("Support agent");
    await page.getByRole("button", { name: "Join and show the token" }).click();
    const dialog = page.getByTestId("copy-once-secret-dialog");
    const secret = dialog.getByTestId("copy-once-secret-value");
    await expect(secret).toBeVisible();
    await expect(secret).toContainText(/- Your access token: nech_ext_[\w-]+/);
    await assertZeroAxeViolations(page, "Copy agent credential");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("You joined", { exact: true })).toBeVisible();
    const reload = await page.reload();
    expect(reload?.status()).toBe(404);
    await inspectPage(reload);
    await expect(page.getByTestId("copy-once-secret-value")).toHaveCount(0);
    expect((await page.content()).includes("nech_ext_")).toBe(false);
  });
});
