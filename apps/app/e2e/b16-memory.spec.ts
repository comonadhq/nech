import { expect, type Page } from "@playwright/test";
import {
  test,
  assertZeroAxeViolations,
  field,
  choose,
  press,
} from "./support/harness";
import { choosePerson, DONE_AND_OPEN, PERSON_OF_HANDOFF } from "./support/work";

async function race(
  page: Page,
  path: string,
  writer: () => Promise<void>,
  button: string,
) {
  const match = (url: URL) => url.pathname === path;
  let changed = false;
  await page.route(match, async (route) => {
    if (route.request().method() === "POST" && !changed) {
      changed = true;
      await writer();
    }
    await route.continue();
  });
  const response = page.waitForResponse(
    (res) => match(new URL(res.url())) && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: button, exact: true }).click();
  const conflict = await response;
  expect(conflict.status(), await conflict.text()).toBe(409);
  await page.unroute(match);
  return conflict;
}
test.describe("[control:b16-memory-ui]", () => {
  test("keeps hidden sources through initial, conflict and realtime refreshes and reviews both replacement versions", async ({
    page,
    board,
  }) => {
    const { alice, bob, url, general, vault, base } = board;
    const visible = {
      kind: "message",
      messageId: await alice.message("Public source"),
    };
    const hidden = {
      kind: "message",
      messageId: await alice.message("Restricted source", vault),
    };
    const create = async (title: string, extra: object = {}) =>
      field(
        (
          await alice.write("memories", {
            title,
            kind: "fact",
            scope: "conversation",
            conversationId: general,
            requestedStatus: "active",
            ...extra,
          })
        ).record,
      );
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const detail = page.getByTestId("memory-detail");
    const editor = page.getByTestId("memory-editor");
    const open = async (id: string) => {
      await page.goto(url + "memory?scope=conversation&memoryId=" + id);
      await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    };
    await bob.login(page, "memory");
    await expect(
      page.getByText(/Only you can see personal memories/),
    ).toBeVisible();
    await button("Create memory").click();
    await page.getByLabel("Title", { exact: true }).fill("Private notebook");
    await assertZeroAxeViolations(page, "Private memory editor");
    await button("Save memory").click();
    await expect(
      detail.getByRole("heading", { name: "Private notebook" }),
    ).toBeVisible();
    await page.getByLabel("Search memories").fill("notebook");
    await expect(page.getByTestId("memory-row")).toContainText(
      "Private notebook",
    );
    await page.getByRole("checkbox", { name: "active", exact: true }).click();
    await expect(page.getByText("No matching memories.")).toBeVisible();
    await page.getByRole("checkbox", { name: "active", exact: true }).click();
    await page.getByTestId("memory-row").click();
    await button("Archive").click();
    await button("Archive memory").click();
    await button("Confirm archive memory").click();
    await expect(detail.getByText("archived", { exact: true })).toBeVisible();
    for (const action of ["update", "resolve"]) {
      for (const mode of ["initial", "conflict", "realtime"]) {
        const title = action + " " + mode;
        const id = await create(title, {
          sources: mode === "initial" ? [visible, hidden] : [visible],
          tags: ["platform"],
          body: "Keep this body",
        });
        const path = base + "memories/" + id;
        const resolve = action === "resolve";
        const dispute = (expectedVersion: number) =>
          alice.write("memories/dispute", {
            memoryId: id,
            expectedVersion,
            reason: "Review this record",
          });
        if (resolve) await dispute(1);
        await open(id);
        await button(resolve ? "Resolve" : "Update").click();
        if (resolve) await choose(page, "Resolution", "updated");
        const draft = "Draft " + title;
        await editor.getByLabel("Title", { exact: true }).fill(draft);
        const save = "Save " + action;
        let version = resolve ? 2 : 1;
        if (mode !== "initial") {
          await button("Remove source 1").click();
          const change = async () => {
            await alice.write("memories/" + action, {
              memoryId: id,
              title: "Concurrent edit",
              expectedVersion: version,
              sources: [visible, hidden],
              ...(resolve ? { resolution: "updated" } : {}),
            });
            version++;
            if (resolve) {
              await dispute(version);
              version++;
            }
          };
          if (mode === "conflict") {
            const response = await race(page, path, change, save);
            expect(response.request().postDataJSON()).toMatchObject({
              sources: [],
            });
            expect(await response.json()).toMatchObject({
              error: {
                code: "MEMORY_VERSION_CONFLICT",
                details: { memoryId: id, currentVersion: version },
              },
            });
          } else await change();
          await expect(
            detail.getByText("Version " + version, { exact: true }),
          ).toBeVisible();
          await expect(button(save)).toBeDisabled();
          await expect(editor.getByText(/This memory changed/)).toBeVisible();
          await button("Review and save again").click();
        }
        await expect(
          editor.getByText(
            "1 sources are hidden from you. Source edits were cleared to preserve them. Your other edits remain.",
          ),
        ).toBeVisible();
        await expect(editor.getByLabel("Source URL")).toHaveCount(0);
        await expect(editor.getByLabel("Title", { exact: true })).toHaveValue(
          draft,
        );
        await expect(detail).not.toContainText(hidden.messageId);
        const receipt = page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === path &&
            res.request().method() === "POST",
        );
        await button(save).click();
        const response = await receipt;
        expect(response.status(), await response.text()).toBe(200);
        const submitted: unknown = response.request().postDataJSON();
        expect(submitted).not.toHaveProperty("sources");
        expect(submitted).toMatchObject({
          action,
          expectedVersion: version,
          title: draft,
          tags: ["platform"],
          body: "Keep this body",
          ...(resolve ? { resolution: "updated" } : {}),
        });
        const current = await alice.api("memories/detail?memoryId=" + id);
        expect(current.record).toMatchObject({
          title: draft,
          currentVersion: version + 1,
        });
        expect(current.latestSources).toMatchObject([visible, hidden]);
        await expect(
          detail.getByText("Version " + (version + 1), { exact: true }),
        ).toBeVisible();
        await detail.getByText("Version history").click();
        await expect(detail.getByText(/Version 1 · /)).toBeVisible();
        if (mode === "initial")
          await assertZeroAxeViolations(
            page,
            action + " with hidden sources and version history",
          );
      }
    }
    for (const both of [false, true]) {
      const target = await create("Target");
      const proposal = await create("Proposal", {
        requestedStatus: "proposed",
        replacesMemoryId: target,
      });
      await open(proposal);
      await button("Confirm").click();
      await race(
        page,
        base + "memories/" + proposal,
        async () => {
          for (const memoryId of both ? [proposal, target] : [target])
            await alice.write("memories/update", {
              memoryId,
              expectedVersion: 1,
              title: "Changed",
            });
        },
        "Save confirm",
      );
      await expect(
        editor.getByText(/version 2 · expectedReplacedVersion 1/),
      ).toBeVisible();
      await expect(button("Save confirm")).toBeDisabled();
      await button("Review and save again").click();
      const post = page.waitForRequest(
        (req) => req.method() === "POST" && req.url().endsWith("/" + proposal),
      );
      await button("Save confirm").click();
      expect((await post).postDataJSON()).toMatchObject({
        action: "confirm",
        expectedVersion: both ? 2 : 1,
        expectedReplacedVersion: 2,
      });
      await expect(detail.getByText("active", { exact: true })).toBeVisible();
    }
    const rejected = await create("Outdated", { requestedStatus: "proposed" });
    await open(rejected);
    await button("Reject").click();
    await button("Save reject").click();
    await expect(detail.getByText("archived", { exact: true })).toBeVisible();
    const before = await create("Earlier");
    const after = await create("Later");
    await open(before);
    await button("Dispute").click();
    await page.getByLabel("Reason", { exact: true }).fill("Correction needed");
    await button("Save dispute").click();
    await expect(detail.getByText("disputed", { exact: true })).toBeVisible();
    await button("Supersede").click();
    await page.getByLabel("Replacement memory ID").fill(after);
    await button("Save supersede").click();
    await expect(detail.getByText("superseded", { exact: true })).toBeVisible();
    const removed = await create("Restricted after opening");
    await open(removed);
    await button("Update").click();
    await editor.getByLabel("Title", { exact: true }).fill("Keep my draft");
    const path = base + "memories/" + removed;
    await page.route(
      (url) => url.pathname === path,
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await alice.write("memories/update", {
          memoryId: removed,
          title: "New version",
          expectedVersion: 1,
        });
        const response = await route.fetch();
        expect(response.status()).toBe(409);
        await board.sql`update public.conversation_members set revoked_at=clock_timestamp() where conversation_id=${general}::uuid and participant_id=${bob.id}::uuid`;
        await route.fulfill({ response });
      },
    );
    const memoryRoutePath = new URL(url + "memory").pathname;
    const denied = page.waitForResponse(
      (res) => new URL(res.url()).pathname === path && res.status() === 404,
    );
    const refreshedAfterRevoke = page.waitForResponse((res) => {
      const targetUrl = new URL(res.url());
      return (
        targetUrl.pathname === memoryRoutePath &&
        targetUrl.searchParams.get("memoryId") === removed &&
        targetUrl.searchParams.has("_rsc") &&
        res.status() === 200
      );
    });
    const refreshedShell = page.waitForResponse(
      (res) => new URL(res.url()).pathname === base + "shell",
    );
    await button("Save update").click();
    await denied;
    await refreshedAfterRevoke;
    expect((await refreshedShell).status()).toBe(200);
    await page.unroute((targetUrl) => targetUrl.pathname === path);
    await expect(
      detail.getByText(/This memory is no longer available/),
    ).toBeVisible();
    await expect(editor.getByLabel("Title", { exact: true })).toHaveValue(
      "Keep my draft",
    );
    await expect(button("Save update")).toBeDisabled();
    await expect(button("Review and save again")).toBeDisabled();
    await expect(editor.getByLabel("Source URL")).toHaveCount(0);
  });

  test("extracts a thread, saves a memory and reviews all stale handoff pins before create", async ({
    board,
    page,
  }) => {
    const { alice, general, base } = board;
    await alice.message("Archive release records");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await alice.login(page);
    await button("Reply in thread").click();
    await button("Extract memories").click();
    await assertZeroAxeViolations(page, "Extract thread memories");
    await button("Extract selected").click();
    await expect(page.getByText(/Extraction .* proposals/)).toBeVisible();
    await button("Close").click();
    await button("Save as memory").click();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
      "Archive release records",
    );
    await button("Save memory").click();
    await expect(
      page.getByRole("link", { name: "Open saved memory" }),
    ).toBeVisible();
    const pins: { title: string; memoryId: string }[] = [];
    for (const title of ["First pin", "Second pin"]) {
      const data = await alice.write("memories", {
        title,
        kind: "fact",
        scope: "conversation",
        conversationId: general,
        requestedStatus: "active",
      });
      pins.push({ title, memoryId: field(data.record) });
    }
    await page.goto(board.url + "work?new=handoff");
    await page.getByLabel("Name of the work").fill("Title of the release");
    await choosePerson(page, PERSON_OF_HANDOFF, "Bob Member");
    await choose(page, "Chat", "#general");
    await page.getByLabel(DONE_AND_OPEN).fill("Summary of the release");
    await button("Add more").click();
    for (const { title } of pins) {
      const box = page.getByRole("combobox", { name: "Add a fact or a file" });
      await box.fill(title);
      await page.getByRole("option", { name: new RegExp(title) }).click();
    }
    await race(
      page,
      base + "handoffs",
      async () => {
        for (const pin of pins)
          await alice.write("memories/update", {
            ...pin,
            expectedVersion: 1,
            summary: "Updated",
          });
      },
      "Pass it on",
    );
    await expect(
      page.getByText(/^This fact changed\. It says now:/),
    ).toHaveCount(2);
    await press(button("Pass it on"));
    await expect(page.getByTestId("work-readiness")).toHaveText(
      "A fact changed. Look at it first.",
    );
    await expect(page.getByLabel("Name of the work")).toHaveValue(
      "Title of the release",
    );
    await assertZeroAxeViolations(page, "Handoff memory review");
    await button("Use the new text").first().click();
    await button("Use the new text").click();
    const posted = page.waitForRequest(
      (req) => req.method() === "POST" && req.url().endsWith("/handoffs"),
    );
    await press(button("Pass it on"));
    expect((await posted).postDataJSON()).toMatchObject({
      memories: pins.map((pin) => ({
        memoryId: pin.memoryId,
        expectedVersion: 2,
      })),
    });
    await page.waitForURL(/handoffId=/u);
  });
});
