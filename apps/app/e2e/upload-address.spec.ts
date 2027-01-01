import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";
import { stackSetting } from "../../../tooling/stack-settings";
import {
  assertZeroAxeViolations,
  closeContext,
  createSupabaseUser,
  deleteSupabaseUser,
  field,
  signInPasswordToken,
  test,
  webOrigin,
} from "./support/harness";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

test.describe("The page behind an upload link", () => {
  const admin = postgres(stackSetting("NECH_TEST_ADMIN_DB_URL"), {
    max: 2,
    prepare: false,
  });
  const suffix = randomUUID().slice(0, 8);
  const [workspaceId, channelId, ownerId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  const owner = {
    email: `upload-link-${suffix}@nech.test`,
    password: `Link!${suffix}`,
    userId: "",
  };
  let token = "";

  test.beforeAll(async () => {
    owner.userId = await createSupabaseUser(owner.email, owner.password);
    await admin`insert into public.workspaces (id, slug, name) values (${workspaceId}, ${`upload-link-${suffix}`}, 'Northwind Studio')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${ownerId}, ${workspaceId}, 'human', 'owner', ${owner.userId}, 'Alice Morgan')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${channelId}, ${workspaceId}, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${channelId}, ${workspaceId}, 'offers', 'Offers')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${workspaceId}, ${channelId}, ${ownerId}, 'owner')`;
    token = await signInPasswordToken(owner.email, owner.password);
  });

  test.afterAll(async () => {
    await deleteSupabaseUser(owner.userId);
    await admin.end({ timeout: 5 });
  });

  async function makeLink(): Promise<string> {
    const made = await fetch(`${API_ORIGIN}/v1/artefacts/upload-address`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-nech-workspace-id": workspaceId,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: channelId,
        filename: "offer.txt",
      }),
    });
    expect(made.status).toBe(201);
    return field(await made.json(), "link");
  }

  const chooseFile = (page: Page, name: string, text: string) =>
    page
      .getByTestId("upload-address-form")
      .locator('input[type="file"]')
      .setInputFiles({
        name,
        mimeType: "text/plain",
        buffer: Buffer.from(text),
      });
  const widthOf = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth);
  const send = (page: Page) =>
    page.getByRole("button", { name: "Send the file", exact: true });

  test("[control:upload-address-e2e-phone] a person with no session sends one file from a phone, and the secret leaves the address of the page", async ({
    browser,
  }) => {
    const link = await makeLink();
    const secret = link.split("#")[1] ?? "";
    expect(link).toBe(`${webOrigin}/upload#${secret}`);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const seen: string[] = [];
    page.on("request", (request) => {
      seen.push(`${request.url()} ${request.headers().referer ?? ""}`);
    });
    try {
      const response = await page.goto(link);
      expect(response?.headers()).toMatchObject({
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "x-robots-tag": "noindex",
      });
      await expect(page.getByTestId("upload-address-line")).toContainText(
        "The file goes from Alice Morgan to #Offers in Northwind Studio.",
      );
      await expect(send(page)).toBeDisabled();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await assertZeroAxeViolations(page, `upload link in ${colorScheme}`);
      }
      await chooseFile(page, `${"Screenshot_20261226".repeat(4)}.txt`, "first");
      await expect(
        page.getByRole("button", { name: /^Remove/ }),
      ).toBeInViewport();
      expect(await widthOf(page)).toBe(390);
      const isSeen = Promise.withResolvers<void>();
      await page.route("**/v1/artefacts/upload-address", async (route) => {
        if (route.request().method() !== "PUT") return route.fallback();
        await isSeen.promise;
        return route.abort();
      });
      await send(page).click();
      await expect(page.getByRole("progressbar")).toBeVisible();
      expect(await widthOf(page)).toBe(390);
      isSeen.resolve();
      await expect(page.getByText("The connection broke.")).toBeVisible();
      await page.unrouteAll();
      await page.reload();
      await chooseFile(page, "Räume und Preise.txt", "chair;240");
      await expect(page.getByText("Räume und Preise.txt")).toBeVisible();
      await send(page).click();
      await expect(page.getByText("Nech has your file")).toBeVisible();
      expect(page.url()).toBe(`${webOrigin}/upload#sent`);
      await expect(page.getByText("Your file is ready")).toBeVisible({
        timeout: 45_000,
      });
      expect(seen.filter((line) => line.includes(secret))).toEqual([]);
      expect(
        [
          ...new Set(
            seen.map((line) => new URL(line.split(" ")[0] ?? "").origin),
          ),
        ].sort(),
      ).toEqual([API_ORIGIN, webOrigin].sort());
      const files =
        await admin`select filename, scan_status from public.artefact_versions
        where workspace_id = ${workspaceId} and filename like any (array['Screenshot%', 'Räume und Preise.txt'])`;
      expect([...files]).toEqual([
        { filename: "Räume und Preise.txt", scan_status: "clean" },
      ]);
      expect(await widthOf(page)).toBe(390);
    } finally {
      await closeContext(context);
    }
  });

  test("[control:upload-address-e2e-broken] a broken line keeps the link open, a second link starts again, and an ended link says what to do", async ({
    page,
  }) => {
    await page.goto(await makeLink());
    await chooseFile(page, "empty.txt", "");
    await send(page).click();
    await expect(page.getByText("This file is empty.")).toBeVisible();
    await chooseFile(page, "offer.txt", "chair;240");
    await expect(page.getByText("This file is empty.")).toBeHidden();
    await page.route("**/v1/artefacts/upload-address", (route) =>
      route.request().method() === "PUT" ? route.abort() : route.fallback(),
    );
    await chooseFile(page, "offer.txt", "chair;240");
    await send(page).click();
    await expect(
      page.getByText(
        "The connection broke. Send the file again. Nech never saves it two times.",
      ),
    ).toBeVisible();
    await page.unrouteAll();
    await expect(page.getByText("offer.txt")).toBeVisible();
    await expect(page.getByTestId("upload-address-content")).toBeFocused();
    await send(page).click();
    await expect(page.getByText("Nech has your file")).toBeVisible();

    await page.reload();
    await expect(
      page.getByText("You sent a file with this link"),
    ).toBeVisible();

    const next = await makeLink();
    await page.evaluate((address) => {
      window.location.href = address;
    }, next);
    await expect(send(page)).toBeVisible();
    await page.goBack();
    await expect(
      page.getByText("You sent a file with this link"),
    ).toBeVisible();
    await expect(send(page)).toBeHidden();
    await page.goForward();
    await expect(send(page)).toBeVisible();
    await admin`update private.upload_addresses set created_at = now() - interval '1 hour', expires_at = now() - interval '1 minute'
      where workspace_id = ${workspaceId} and used_at is null`;
    await page.reload();
    await expect(page.getByText("This link ended")).toBeVisible();
    await assertZeroAxeViolations(page, "ended upload link");
    await page.goto(await makeLink());
    await expect(send(page)).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = "nech_upl_cut";
    });
    await expect(page.getByText("This link is not complete")).toBeVisible();
  });
});
