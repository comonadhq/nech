import { randomBytes, randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  CREDENTIAL_PURPOSES,
  describeCredentialRefusal,
} from "../src/lib/adapters-model";
import {
  test,
  choose,
  field,
  assertZeroAxeViolations as scan,
} from "./support/harness";
const settings = {
  email: {
    displayName: "Mail desk",
    emailFrom: "team@example.org",
    emailReplyDomain: "example.org",
  },
  telegram: { displayName: "Chat desk", telegramBotUsername: "team_bot" },
};
function watch(page: Page, secrets: string[] = []) {
  const responses: Promise<string>[] = [];
  page.on("response", (response) => {
    responses.push(
      response.allHeaders().then((headers) => JSON.stringify(headers)),
    );
    if (
      response.headers()["content-type"]?.includes("text/event-stream") ||
      (response.status() >= 300 && response.status() < 400)
    )
      return;
    if (
      response.request().method() === "POST" &&
      response.url().endsWith("/link-code")
    )
      return;
    responses.push(response.text());
  });
  async function check(label: string) {
    await scan(page, label);
    const surfaces = [
      await page.content(),
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
      ...(await Promise.all(responses)),
    ];
    for (const secret of secrets)
      expect(
        surfaces.some((value) => value.includes(secret)),
        label,
      ).toBe(false);
  }
  return { secrets, check };
}
test.describe("[control:b21-e2e-adapters] Adapters", () => {
  test("admins configure both adapters and see only credential outcomes", async ({
    board,
    page,
  }) => {
    await board.alice.login(page, "adapters");
    const { secrets, check } = watch(page);
    await check("empty adapters");
    for (const kind of ["email", "telegram"] as const) {
      const name = settings[kind].displayName;
      const form = page
        .getByRole("heading", { name: "New adapter" })
        .locator("..");
      if (kind === "telegram") await choose(page, "Adapter kind", kind);
      await form.getByLabel("Display name").fill(name);
      if (kind === "email") {
        await form.getByLabel("Email from").fill(settings.email.emailFrom);
        await form
          .getByLabel("Email reply domain")
          .fill(settings.email.emailReplyDomain);
      } else
        await form
          .getByLabel("Telegram bot username")
          .fill(settings.telegram.telegramBotUsername);
      await check("new " + kind);
      await form.getByRole("button", { name: "Create adapter" }).click();
      const card = page
        .getByRole("heading", { name: name + " · " + kind })
        .locator("..");
      await expect(card).toBeVisible();
      await check("configured " + kind);
      for (const purpose of CREDENTIAL_PURPOSES[kind]) {
        await card.getByRole("button", { name: "Set credential" }).click();
        const dialog = page.getByRole("dialog");
        await choose(page, "Purpose", purpose);
        const secret =
          purpose === "resend_webhook_secret"
            ? "whsec_" + randomBytes(32).toString("base64")
            : randomUUID();
        secrets.push(secret);
        const input = dialog.getByLabel("Secret");
        await input.fill(secret);
        await scan(page, "enter " + purpose);
        const saved = page.waitForResponse((r) =>
          r.url().endsWith("/credentials"),
        );
        await dialog.getByRole("button", { name: "Save credential" }).click();
        const malformed = purpose === "telegram_bot_token";
        const response = await saved;
        expect(response.status()).toBe(malformed ? 400 : 200);
        if (!malformed)
          expect(await response.json()).toEqual({ outcome: "ok" });
        await expect(
          dialog.getByText(
            malformed ? describeCredentialRefusal(400, purpose) : "ok",
            {
              exact: true,
            },
          ),
        ).toBeVisible();
        await expect(input).toHaveValue("");
        await check("saved " + purpose);
        await dialog
          .getByRole("button", { name: "Close", exact: true })
          .click();
        await expect(dialog).toBeHidden();
        await check("closed " + purpose);
      }
    }
    await page.reload();
    await expect(page.getByText("Workspace adapters")).toBeVisible();
    await check("admin reload");
  });
  test("members bind email and see the Telegram command only once", async ({
    board,
    page,
  }) => {
    const secrets: string[] = [];
    for (const kind of ["email", "telegram"] as const) {
      const id = field(
        await board.alice.api("adapters", {
          adapterId: null,
          expectedVersion: 0,
          kind,
          settings: settings[kind],
        }),
        "adapterId",
      );
      const secret = randomUUID();
      secrets.push(secret);
      await board.alice.api("adapters/" + id + "/credentials", {
        purpose: "reply_token_key",
        secret,
      });
      if (kind === "email")
        await board.alice.api("adapters/" + id + "/credentials", {
          purpose: "resend_api_key",
          secret: randomUUID(),
        });
      else
        await board.sql`insert into private.adapter_credentials(workspace_id,adapter_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id,provider_account) values (${board.id},${id},'telegram_secret_token',1,'test',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)},${board.alice.id},'111')`;
    }
    await board.sql`update auth.users set confirmation_sent_at=email_confirmed_at where id=${board.bob.user}`;
    await board.bob.login(page, "adapters");
    const { check } = watch(page, secrets);
    await expect(page.getByText("Workspace adapters")).toHaveCount(0);
    await check("member adapters");
    await page.getByLabel("Email", { exact: true }).fill(board.bob.email);
    await page.getByRole("button", { name: "Bind email" }).click();
    await expect(
      page.getByText(board.bob.email + " ·", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByText("The person who controls this mail account"),
    ).toBeVisible();
    await expect(page.getByText("Telegram bot: @team_bot")).toBeVisible();
    await check("bound email");
    await page
      .getByRole("button", { name: "Create Telegram link code" })
      .click();
    const dialog = page.getByTestId("copy-once-secret-dialog");
    const command = await dialog
      .getByTestId("copy-once-secret-value")
      .innerText();
    expect(/^\/start \S+$/.test(command)).toBe(true);
    await scan(page, "copy once");
    secrets.push(command.slice(7));
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    await check("dismissed command");
    await page.reload();
    await expect(
      page.getByText(board.bob.email + " ·", { exact: false }),
    ).toBeVisible();
    await check("member reload");
  });
});
