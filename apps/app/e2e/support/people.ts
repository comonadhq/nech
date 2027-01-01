import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { field, redeemInvitation, webOrigin, type Board } from "./harness";
import { pane, paneButton } from "./work";

const literal = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const peopleRows = (page: Page): Locator =>
  page.getByTestId("people-row");

export const peopleRowLink = (page: Page, title: string): Locator =>
  peopleRows(page).filter({
    hasText: new RegExp(`^${literal(title)}(, waits for you)?$`, "u"),
  });

export const peopleRow = (page: Page, title: string): Locator =>
  page
    .locator("[data-slot=list-row]")
    .filter({ has: peopleRowLink(page, title) });

export const seenIn = (part: Locator, text: string): Locator =>
  part.getByText(text, { exact: true }).filter({ visible: true });

export const peopleGroup = (page: Page, title: string): Locator =>
  page.locator("[data-slot=list-group]").filter({
    has: page.getByRole("heading", {
      level: 2,
      name: new RegExp(`^${literal(title)} \\d`, "u"),
    }),
  });

export async function openPeople(
  page: Page,
  board: Pick<Board, "slug">,
  query = "",
): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}/agents${query}`);
  await expect(page.locator("[data-slot=page-bar] h1")).toHaveText(
    "People and AI",
  );
  await expect(page.getByTestId("people-loading")).toHaveCount(0);
}

export async function choosePageAction(
  page: Page,
  name: string | RegExp,
): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name }).click();
}

export async function choosePaneAction(
  page: Page,
  name: string,
): Promise<void> {
  await paneButton(page, "More actions").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

export async function waitForProfileForm(page: Page): Promise<void> {
  await expect(
    pane(page).locator("input:not([type=hidden]), textarea").first(),
  ).toBeFocused();
}

export async function openConnections(page: Page): Promise<void> {
  await page.getByRole("link", { name: "People and AI", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "People and AI", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("people-loading")).toHaveCount(0);
  await choosePageAction(page, "Connections and keys");
  await expect(
    page.getByRole("heading", { name: "Connections and keys", level: 1 }),
  ).toBeVisible();
}

export const searchPeople = (page: Page): Locator =>
  page.getByRole("searchbox", { name: "Who knows about", exact: true });

export const audience = (
  page: Page,
  name: "All" | "Yours" | "Guests",
): Locator => page.getByRole("radio", { name, exact: true });

export async function seedPerson(board: Board, name: string): Promise<string> {
  const id = randomUUID();
  await board.sql`
    insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
    values (${id}, ${board.id}, 'human', 'member', ${randomUUID()}, ${name}, ${"person-" + id.slice(0, 8)})`;
  return id;
}

export async function seedAi(
  board: Board,
  name: string,
  {
    personId = null,
    kind = "agent",
    app = null,
    access = "works",
    topics = [],
  }: {
    readonly personId?: string | null;
    readonly kind?: "agent" | "service";
    readonly app?: string | null;
    readonly access?: "works" | "stopped" | "ended_with_owner";
    readonly topics?: readonly string[];
  } = {},
): Promise<string> {
  const id = randomUUID();
  await board.sql`
    insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id, knowledge_domains)
    values (${id}, ${board.id}, ${kind}, 'member', ${name}, ${"ai-" + id.slice(0, 8)}, ${personId}, ${topics}::text[])`;
  await board.sql`
    insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${board.id}, ${board.general}, ${id}, 'member')`;
  if (app !== null)
    await board.sql`
      insert into public.connections (workspace_id, participant_id, transport, provider, status, revoked_at, revoke_reason)
      values (${board.id}, ${id}, ${access === "ended_with_owner" ? "webhook" : "mcp"}, ${app}, ${access === "stopped" ? "revoked" : "active"},
        ${access === "stopped" ? new Date() : null}, ${access === "ended_with_owner" ? "agent_owner_changed" : null})`;
  return id;
}

export async function postAs(
  board: Board,
  senderId: string,
  text: string,
  minutesAgo: number,
): Promise<void> {
  const id = randomUUID();
  await board.sql.begin(async (tx) => {
    const [row] = await tx`
      update public.conversations set last_sequence = last_sequence + 1
       where id = ${board.general} returning last_sequence`;
    await tx`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, posted_at)
      values (${id}, ${board.id}, ${board.general}, ${senderId}, ${row?.last_sequence}, ${id}, ${"0".repeat(64)}, ${tx.json([{ type: "text", text }])}, ${new Date(Date.now() - minutesAgo * 60_000)})`;
  });
}

export async function makeInviteLink(
  board: Board,
  {
    manager = board.alice,
    conversationId = board.general,
    waits = false,
  }: {
    readonly manager?: Board["alice"];
    readonly conversationId?: string;
    readonly waits?: boolean;
  } = {},
): Promise<string> {
  return field(
    await manager.api("invitations", {
      conversationId,
      requireApproval: waits,
    }),
    "url",
  );
}

export async function seedGuest(
  board: Board,
  name: string,
  access: Parameters<typeof makeInviteLink>[1] = {},
) {
  return redeemInvitation(await makeInviteLink(board, access), name);
}

export async function readGuestStatus(
  { sql }: Pick<Board, "sql">,
  contactId: string,
): Promise<unknown> {
  const [guest] = await sql`
    select status from public.contacts where id = ${contactId}`;
  return guest?.status;
}

export interface KeptAnswer {
  readonly path: string;
  readonly text: string;
}

export async function keepAnswers(
  page: Page,
  { base }: Pick<Board, "base">,
): Promise<readonly KeptAnswer[]> {
  const answers: KeptAnswer[] = [];
  await page.route(`**${base}**`, async (route) => {
    const response = await route.fetch();
    answers.push({
      path: new URL(route.request().url()).pathname.slice(base.length),
      text: await response.text(),
    });
    await route.fulfill({ response });
  });
  return answers;
}

export async function keepPanePresses(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const presses: string[] = [];
    Reflect.set(window, "panePresses", presses);
    document.addEventListener(
      "click",
      ({ target }) => {
        if (
          target instanceof Element &&
          target.closest("[data-slot=side-pane]") !== null
        )
          presses.push(target.textContent ?? "");
      },
      true,
    );
  });
}

export const readPanePresses = (page: Page): Promise<unknown> =>
  page.evaluate(() => Reflect.get(window, "panePresses"));

export const scrollsSideways = (page: Page): Promise<boolean> =>
  page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        "[data-slot=side-pane], [data-slot=side-pane-body]",
      ),
    ].some((part) => part.scrollWidth > part.clientWidth),
  );
