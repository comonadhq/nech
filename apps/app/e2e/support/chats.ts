import { randomUUID } from "node:crypto";
import {
  expect,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { closeContext, field, webOrigin, type Board } from "./harness";

export const chatRows = (page: Page): Locator =>
  page.locator("main").getByTestId("chat-row");

export const chatRow = (page: Page, name: string): Locator =>
  chatRows(page).filter({
    hasText: new RegExp(
      `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(, .*)?$`,
      "u",
    ),
  });

export const chatBar = (page: Page): Locator =>
  page.locator("main [data-slot=page-bar]");

export async function openChats(
  page: Page,
  board: Pick<Board, "slug">,
): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}/chats`);
  await expect(chatBar(page).getByRole("heading", { level: 1 })).toHaveText(
    "Chats",
  );
}

export async function addChannel(
  board: Board,
  slug: string,
  { hasAlice = true }: { readonly hasAlice?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  const { sql } = board;
  await sql`insert into public.conversations (id, workspace_id, kind) values (${id}, ${board.id}, 'public_channel')`;
  await sql`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${board.id}, ${slug}, ${slug})`;
  for (const [person, role] of [
    [board.bob, "owner"],
    ...(hasAlice ? ([[board.alice, "member"]] as const) : []),
  ] as const)
    await sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${board.id}, ${id}, ${person.id}, ${role})`;
  return id;
}

export const openDirect = async (
  call: (path: string, body: object) => Promise<unknown>,
  participantId: string,
): Promise<string> =>
  field(
    await call("direct-messages", { participantIds: [participantId] }),
    "conversationId",
  );

export async function sumOfBadges(page: Page): Promise<number> {
  const texts = await page
    .locator("main")
    .getByTestId("chat-for-you")
    .allTextContents();
  return texts.reduce((sum, text) => sum + Number(text.replace("@", "")), 0);
}

export async function deleteFirstMessage(
  board: Board,
  browser: Browser,
): Promise<void> {
  const context = await browser.newContext();
  const pageOfAlice = await context.newPage();
  await board.alice.login(pageOfAlice);
  const message = pageOfAlice.getByTestId("message-item");
  await message.hover();
  await message.getByRole("button", { name: "Delete" }).click();
  const deletion = pageOfAlice.waitForResponse(
    (response) => response.request().method() === "DELETE",
  );
  await message.getByRole("button", { name: "Confirm delete" }).click();
  expect((await deletion).ok()).toBe(true);
  await closeContext(context);
}
