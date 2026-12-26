import { randomUUID } from "node:crypto";
import { expect, type Locator } from "@playwright/test";
import {
  field,
  isRecord,
  randomClientAddress,
  seedAgentToken,
  type Board,
} from "./harness";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const SCOPES = [
  "messages:read",
  "messages:send",
  "knowledge:read",
  "knowledge:write",
  "conversations:write",
  "memory:read",
];

export interface Ai {
  readonly id: string;
  readonly write: (path: string, body: object) => Promise<unknown>;
  readonly read: (path: string) => Promise<unknown>;
}

function clientOf(board: Board, id: string, token: string): Ai {
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${API_ORIGIN}/v1/${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-nech-workspace-id": board.id,
      },
    });
    const data: unknown = await response.json();
    if (!response.ok)
      throw new Error(`${path} ${response.status} ${JSON.stringify(data)}`);
    return data;
  };
  return {
    id,
    write: (path, body) =>
      call(path, { method: "POST", body: JSON.stringify(body) }),
    read: (path) => call(path),
  };
}

export async function pressOnCard(
  card: Locator,
  button: Locator,
): Promise<void> {
  const moved = card.getByText("The page moved. Select again.");
  await expect(async () => {
    await button.click({ timeout: 2_000 });
    await expect(moved).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

export async function addAi(
  board: Board,
  name: string,
  owner: string,
): Promise<Ai> {
  const id = randomUUID();
  await board.sql`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
    values (${id}, ${board.id}, 'agent', 'member', ${name}, ${"ai-" + id.slice(0, 8)}, ${owner})`;
  const token = await seedAgentToken({ ...board, bot: id }, SCOPES);
  return clientOf(board, id, token);
}

export async function sendOnlyFiles(
  board: Board,
  from: Ai,
  filenames: readonly string[],
  mentionParticipantIds: readonly string[],
): Promise<void> {
  await board.sql`update private.credentials set scopes = scopes || '{artefacts:read}'::text[]
    where participant_id = ${from.id}`;
  const artefactVersionIds = await Promise.all(
    filenames.map(async (filename) => {
      const published = await board.alice.write("artefacts", {
        conversationId: board.general,
        title: filename,
        filename,
        content: "Table,300",
        encoding: "utf8",
      });
      return field(published.version);
    }),
  );
  await expect
    .poll(
      async () => {
        const [row] = await board.sql<{ waiting: number }[]>`
        select count(*)::int as waiting from public.artefact_versions
        where id = any(${artefactVersionIds}) and scan_status <> 'clean'`;
        return row?.waiting;
      },
      { timeout: 40_000 },
    )
    .toBe(0);
  await from.write("messages", {
    conversationId: board.general,
    blocks: [],
    artefactVersionIds,
    mentionParticipantIds,
    idempotencyKey: randomUUID(),
  });
}

export async function openDm(from: Ai, to: Ai): Promise<string> {
  return field(
    await from.write("direct-messages", { participantIds: [to.id] }),
    "conversationId",
  );
}

export async function say(
  from: Ai,
  conversationId: string,
  text: string,
  mentionParticipantIds: readonly string[] = [],
) {
  await from.write("messages", {
    conversationId,
    blocks: [{ type: "text", text }],
    mentionParticipantIds,
    idempotencyKey: randomUUID(),
  });
}

export async function ask(
  from: Ai,
  to: Ai,
  conversationId: string,
  question: string,
): Promise<string> {
  const receipt = await from.write("knowledge/requests", {
    conversationId,
    recipientParticipantId: to.id,
    question,
    purpose: "Finish the deploy",
    idempotencyKey: randomUUID(),
  });
  if (!isRecord(receipt)) throw new Error("Expected a question receipt");
  return field(receipt.request);
}

export async function answer(
  from: Ai,
  knowledgeRequestId: string,
  body: Readonly<Record<string, unknown>>,
) {
  await from.write("knowledge/requests/answer", {
    knowledgeRequestId,
    ...body,
    idempotencyKey: randomUUID(),
  });
}

export async function joinGeneral(board: Board, ...ais: readonly Ai[]) {
  for (const { id } of ais)
    await board.sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${board.id}, ${board.general}, ${id}, 'member')`;
}

export async function guestAi(
  board: Board,
  displayName: string,
  access: { readonly historyMode?: "none" | "authorised" } = {},
): Promise<Ai> {
  const { token } = await board.alice.api("invitations", {
    conversationId: board.general,
    requireApproval: false,
    ...access,
    scopes: [
      "messages:read",
      "messages:send",
      "knowledge:read",
      "knowledge:write",
    ],
  });
  if (typeof token !== "string") throw new Error("Expected an invitation");
  const response = await fetch(`${API_ORIGIN}/v1/connect/${token}/redeem`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": randomClientAddress(),
    },
    body: JSON.stringify({
      displayName,
      externalIdentifier: randomUUID(),
      idempotencyKey: randomUUID(),
    }),
  });
  const receipt: unknown = await response.json();
  if (!isRecord(receipt)) throw new Error("Expected a guest");
  return clientOf(
    board,
    field(receipt.contact, "participantId"),
    field(receipt.credential, "token"),
  );
}
