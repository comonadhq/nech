import { expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { DELETE as deleteMessage } from "../src/app/api/workspaces/[workspaceSlug]/messages/route";
import { GET as previewDeletion } from "../src/app/api/workspaces/[workspaceSlug]/messages/deletion/route";
import * as api from "../src/lib/api-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as auth from "../src/lib/supabase-server";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const CHAT = "50000000-0000-4000-8000-000000000001";
const MESSAGE = "60000000-0000-4000-8000-000000000001";
const FILE = {
  artefactId: "20000000-0000-4000-8000-000000000001",
  filename: "offer.pdf",
};
const PLACE = `conversationId=${CHAT}&messageId=${MESSAGE}`;
const context = { params: Promise.resolve({ workspaceSlug: "northwind" }) };
const origin = getCanonicalWebOrigin();

const requestFor = (path: string, method: "GET" | "DELETE", from = origin) =>
  new NextRequest(`${origin}/api/workspaces/northwind/${path}`, {
    method,
    headers: { origin: from },
  });

async function withApi(
  answer: () => Response,
  run: () => Promise<Response>,
): Promise<{
  readonly calls: readonly string[];
  readonly status: number;
  readonly body: unknown;
}> {
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: WORKSPACE,
    accessToken: "local",
    email: "maya@example.test",
  });
  const workspaces = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      workspaces: [
        {
          workspaceSlug: "northwind",
          workspaceId: WORKSPACE,
          participantId: WORKSPACE,
          workspaceName: "Northwind",
          role: "member",
        },
      ],
    },
  });
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      calls.push(`${init?.method} ${url.pathname}${url.search}`);
      return answer();
    },
    { preconnect: original.preconnect },
  );
  try {
    const response = await run();
    return { calls, status: response.status, body: await response.json() };
  } finally {
    globalThis.fetch = original;
    session.mockRestore();
    workspaces.mockRestore();
  }
}

const deleted = {
  id: MESSAGE,
  conversationId: CHAT,
  sequence: "4",
  deletedAt: "2026-12-26T08:20:00.000Z",
  deletedByParticipantId: WORKSPACE,
  alreadyDeleted: false,
};

test("[control:message-deletion-flag] the word about the files reaches the API only when it is true", async () => {
  const withFiles = {
    ...deleted,
    files: [
      { ...FILE, result: "gone" },
      { ...FILE, result: "task" },
    ],
  };
  expect(
    await withApi(
      () => Response.json(withFiles),
      () =>
        deleteMessage(
          requestFor(`messages?${PLACE}&deleteFiles=true`, "DELETE"),
          context,
        ),
    ),
  ).toEqual({
    calls: [`DELETE /v1/messages?${PLACE}&deleteFiles=true`],
    status: 200,
    body: withFiles,
  });
  expect(
    await withApi(
      () => Response.json(deleted),
      () => deleteMessage(requestFor(`messages?${PLACE}`, "DELETE"), context),
    ),
  ).toEqual({
    calls: [`DELETE /v1/messages?${PLACE}`],
    status: 200,
    body: deleted,
  });
});

test.each(["false", "", "TRUE", "1"])(
  "[control:message-deletion-flag] the value %p about the files stops before the API",
  async (value) => {
    const { calls, status } = await withApi(
      () => Response.json(deleted),
      () =>
        deleteMessage(
          requestFor(`messages?${PLACE}&deleteFiles=${value}`, "DELETE"),
          context,
        ),
    );
    expect({ calls, status }).toEqual({ calls: [], status: 400 });
  },
);

const NAMED = [FILE.artefactId, "20000000-0000-4000-8000-000000000002"];

test("[control:message-deletion-named-route] the named files reach the API in one key", async () => {
  expect(
    await withApi(
      () => Response.json(deleted),
      () =>
        deleteMessage(
          requestFor(
            `messages?${PLACE}&deleteFiles=true&artefactIds=${NAMED.join(",")}`,
            "DELETE",
          ),
          context,
        ),
    ),
  ).toEqual({
    calls: [
      `DELETE /v1/messages?${PLACE}&deleteFiles=true&artefactIds=${NAMED.join("%2C")}`,
    ],
    status: 200,
    body: deleted,
  });
});

test.each([
  [
    "a list of files without the word deleteFiles",
    `artefactIds=${FILE.artefactId}`,
  ],
  ["an empty list", "deleteFiles=true&artefactIds="],
  ["a name in place of an ID", "deleteFiles=true&artefactIds=offer.pdf"],
  [
    "eleven files",
    `deleteFiles=true&artefactIds=${Array.from({ length: 11 }, () => FILE.artefactId).join(",")}`,
  ],
])(
  "[control:message-deletion-named-route] %s stops before the API",
  async (_, query) => {
    const { calls, status } = await withApi(
      () => Response.json(deleted),
      () =>
        deleteMessage(
          requestFor(`messages?${PLACE}&${query}`, "DELETE"),
          context,
        ),
    );
    expect({ calls, status }).toEqual({ calls: [], status: 400 });
  },
);

test("[control:message-deletion-look] the page reads what happens to the files, and an older API gives its 404", async () => {
  const preview = {
    files: [{ ...FILE, staysBecause: null, uploadedByParticipantId: null }],
  };
  const look = () =>
    previewDeletion(requestFor(`messages/deletion?${PLACE}`, "GET"), context);
  expect(await withApi(() => Response.json(preview), look)).toEqual({
    calls: [`GET /v1/messages/deletion?${PLACE}`],
    status: 200,
    body: preview,
  });
  const old = await withApi(
    () =>
      Response.json(
        { error: { code: "NOT_FOUND", message: "not found" } },
        { status: 404 },
      ),
    look,
  );
  expect(old.status).toBe(404);
});

test.each([
  `conversationId=${CHAT}`,
  `messageId=${MESSAGE}`,
  `conversationId=&messageId=${MESSAGE}`,
  `${PLACE}&messageId=${MESSAGE}`,
])(
  "[control:message-deletion-look] the query %p stops before the API",
  async (query) => {
    const { calls, status } = await withApi(
      () => Response.json({ files: [] }),
      () =>
        previewDeletion(
          requestFor(`messages/deletion?${query}`, "GET"),
          context,
        ),
    );
    expect({ calls, status }).toEqual({ calls: [], status: 400 });
  },
);
