import { randomUUID } from "node:crypto";
import { expect, type Request } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  test,
  webOrigin,
} from "./support/harness";

test.describe("[control:b16-threads-ui]", () => {
  test("retains one stream across routes and opens reply 101 after login with independent composers", async ({
    board,
    page,
  }) => {
    const { alice, bob, id, general, sql, url } = board;
    const root = randomUUID(),
      last = randomUUID(),
      other = randomUUID(),
      otherSlug = "second-" + other.slice(0, 8);
    await sql`insert into public.workspaces(id,slug,name) values(${other},${otherSlug},'Second workspace')`;
    await sql`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(gen_random_uuid(),${other},'human','owner',${alice.user},'Alice')`;
    await sql`update public.conversations set last_sequence=153 where id=${general}`;
    await sql`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,thread_root_message_id,broadcast_to_channel)
 select case when g=52 then ${root}::uuid when g=153 then ${last}::uuid else gen_random_uuid() end, ${id}::uuid, ${general}::uuid,${bob.id}::uuid,g,'thread-seed-'||g::text,repeat('a',64),jsonb_build_array(jsonb_build_object('type','text','text','Board note '||g::text)),case when g>52 then ${root}::uuid end,false from generate_series(1,153) as g`;
    const dm = field(
      await alice.api("direct-messages", { participantIds: [bob.id] }),
      "conversationId",
    );
    await bob.message("Private hello", dm);
    const streams = new Set<Request>();
    let opened = 0;
    page.on("request", (req) => {
      if (
        req.method() === "GET" &&
        new URL(req.url()).pathname === "/v1/realtime/events"
      ) {
        streams.add(req);
        opened++;
      }
    });
    page.on("requestfinished", (req) => streams.delete(req));
    page.on("requestfailed", (req) => streams.delete(req));
    const live = async () => {
      await expect(page.getByTestId("realtime-status")).toHaveText("Live");
      await expect.poll(() => streams.size).toBe(1);
    };
    await alice.login(
      page,
      "channels/general?thread=" + root + "&message=" + last,
    );
    await live();
    const drawer = page.getByTestId("thread-drawer");
    await expect(
      drawer.getByText("Board note 153", { exact: true }),
    ).toBeVisible();
    const feed = page.getByTestId("message-feed");
    const row = feed.locator('[data-message-id="' + root + '"]');
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(row.getByTestId("latest-reply")).toHaveText(
      "Bob Member · Board note 153",
    );
    await expect(
      row.getByRole("button", { name: "101 replies" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Load older threads" }).click();
    await expect(feed.getByText("Board note 1", { exact: true })).toBeVisible();
    const composer = page.getByRole("textbox", { name: "Message #general" });
    const reply = drawer.getByRole("textbox", { name: "Reply in thread" });
    await page.getByRole("button", { name: /New thread/ }).click();
    await expect(composer).toBeFocused();
    await composer.fill(
      Array.from({ length: 51 }, (_, i) => "@member" + i).join(" "),
    );
    await expect(
      page.getByText("Only the first 50 mentions notify"),
    ).toBeVisible();
    await composer.fill("");
    await composer.pressSequentially("Ping @bo");
    await page.getByRole("option", { name: /@bob/ }).click();
    await expect(page.getByLabel("Mention preview")).toContainText("@bob");
    await reply.fill("Reply to @alice");
    await reply.press("Control+Enter");
    await expect(
      drawer
        .getByTestId("thread-message-body")
        .filter({ hasText: "Reply to" })
        .getByTestId("mention-link"),
    ).toHaveText("@alice");
    await expect(composer).toHaveValue(/Ping @bob/);
    await reply.fill("Unsent reply");
    await composer.press("Control+Enter");
    await expect(feed.getByTestId("mention-link")).toHaveText("@bob");
    await expect(reply).toHaveValue("Unsent reply");
    await expect(row.getByTestId("latest-reply")).toContainText("Reply to");
    await assertZeroAxeViolations(page, "Threads and reply pane");
    await page.getByRole("button", { name: "Close thread" }).click();
    for (const name of ["Tasks", "Knowledge", "Memory"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      await expect(
        page.getByRole("heading", {
          name: name === "Tasks" ? "Requests" : name,
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole("tab", { name: "Personal" })).toHaveCount(0);
      await assertZeroAxeViolations(page, name + " tab");
    }
    await page.getByRole("link", { name: /^vault/i }).click();
    await expect(
      page.getByRole("heading", { name: "#vault", exact: true }),
    ).toBeVisible();
    await live();
    await page.getByRole("link", { name: /Bob Member/ }).click();
    await expect(
      page.getByRole("heading", { name: "Bob Member", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Private hello")).toBeVisible();
    await live();
    expect(opened).toBe(1);
    for (const path of ["dm/" + general, "channels/unknown"]) {
      await page.goto(url + path);
      await expect(
        page.getByText(/not found|could not be found|404/i).first(),
      ).toBeVisible();
      await live();
    }
    await page.goto(webOrigin + "/w/" + otherSlug);
    await expect(page.getByText("Second workspace").first()).toBeVisible();
    await live();
    await page.goto(url + "channels/general");
    await live();
  });
  test("links only stored mentions after a rename, handle reuse, and a dual-stored swap", async ({
    board,
    page,
  }) => {
    const { alice, bob } = board;
    await alice.message("Single @bob");
    await alice.message("Pair @alice and @bob");
    await alice.login(page);
    const single = page
      .getByTestId("message-body")
      .filter({ hasText: "Single" });
    const pair = page.getByTestId("message-body").filter({ hasText: "Pair" });
    const check = async (label: string, id: string) =>
      expect(
        pair.getByRole("link", { name: label, exact: true }),
      ).toHaveAttribute(
        "href",
        "/w/" + board.slug + "/agents?participantId=" + id,
      );
    await check("@bob", bob.id);
    await bob.api("participants/profile", { handle: "renamed" });
    await page.reload();
    await expect(single).toHaveText("Single @bob");
    await expect(single.getByTestId("mention-link")).toHaveCount(0);
    await alice.api("participants/profile", { handle: "bob" });
    await page.reload();
    await expect(single).toHaveText("Single @bob");
    await expect(single.getByTestId("mention-link")).toHaveCount(0);
    await check("@bob", alice.id);
    await bob.api("participants/profile", { handle: "alice" });
    await page.reload();
    await check("@alice", bob.id);
    await check("@bob", alice.id);
    await assertZeroAxeViolations(page, "Linked mentions");
  });
});
