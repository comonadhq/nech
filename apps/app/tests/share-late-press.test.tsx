import { expect, test } from "bun:test";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { useShareDialog } from "../src/components/contacts/use-share-dialog";
import { createAppQueryClient } from "../src/components/providers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { ContactRow } from "../src/lib/contacts-model";
import { startSmallDom } from "./support/small-dom";

const openRoot = startSmallDom();

const CHROME = {
  workspaceSlug: "northwind",
  status: "unavailable",
  outcome: { kind: "not_found" },
} as const;
const OFFICE = "60000000-0000-4000-8000-000000000020";
const DANA: ContactRow = {
  id: "60000000-0000-4000-8000-000000000060",
  participantId: "60000000-0000-4000-8000-000000000006",
  conversationId: OFFICE,
  scopes: ["messages:read", "messages:send"],
  createdAt: "2026-12-20T09:00:00.000Z",
  status: "pending_approval",
  historyMode: "none",
  pinnedThreadRootId: null,
  hardExpiresAt: null,
  domain: null,
  domainStatus: "unverified",
  handle: "dana",
  displayName: "Dana Reed",
  canReplaceCredential: true,
};
const LEFT = {
  status: "revoked",
  leftAt: "2026-12-26T21:05:00.000Z",
} as const;

function Dialog() {
  const [busy, setBusy] = React.useState(false);
  const state = useShareDialog({
    workspaceSlug: "northwind",
    conversationId: OFFICE,
    threadRootId: undefined,
    threadRoots: [],
    busy,
    onBusyChange: setBusy,
    onChanged: undefined,
  });
  return (
    <main>
      <button type="button" onClick={() => void state.letIn(DANA.id)}>
        Let in
      </button>
      <button type="button" onClick={() => void state.stopGuest(DANA.id)}>
        Stop access
      </button>
      <p data-testid="error">{state.error ?? "none"}</p>
      <p data-testid="busy">{busy ? "busy" : "free"}</p>
    </main>
  );
}

test.each([
  [
    "Let in",
    "not_pending",
    LEFT,
    "Dana Reed left the chat. To let them in again, make a new link.",
  ],
  [
    "Let in",
    "not_pending",
    { status: "revoked" },
    "Dana Reed has no access any more. To let them in again, make a new link.",
  ],
  ["Let in", "not_pending", { status: "active" }, "none"],
  ["Stop access", "already_revoked", LEFT, "none"],
  [
    "Let in",
    "not_pending",
    null,
    "The result is unknown. Look here again before you try it a second time.",
  ],
] as const)(
  "[control:share-late-press] %s after %s says what happened, with no code",
  async (button, code, after, words) => {
    let isLate = false;
    const serve = async (input: string | URL | Request, init?: RequestInit) => {
      const { pathname } = new URL(
        input instanceof Request ? input.url : input,
        "http://nech.test",
      );
      if ((init?.method ?? "GET") !== "GET") {
        isLate = true;
        return Response.json(
          { error: { code: "CONFLICT", message: code } },
          { status: 409 },
        );
      }
      if (pathname.endsWith("/invitations"))
        return Response.json({ invitations: [] });
      if (isLate && after === null) return new Response("{}", { status: 503 });
      return Response.json({
        contacts: [isLate ? { ...DANA, ...after } : DANA],
      });
    };
    globalThis.fetch = Object.assign(serve, {
      preconnect: globalThis.fetch.preconnect,
    });
    const client = createAppQueryClient();
    const app = await openRoot(
      <QueryClientProvider client={client}>
        <WorkspaceChromeProvider value={CHROME}>
          <Dialog />
        </WorkspaceChromeProvider>
      </QueryClientProvider>,
      () => client.isFetching() > 0,
    );
    await app.press(button);
    expect(app.textOf("error")).toBe(words);
  },
);

test("[control:share-late-press-offline] with no connection, a press says that the result is unknown and leaves the dialog open", async () => {
  let isOnline = true;
  const serve = async (input: string | URL | Request) => {
    if (!isOnline) throw new TypeError("network");
    return Response.json(
      String(input).includes("/invitations")
        ? { invitations: [] }
        : { contacts: [DANA] },
    );
  };
  globalThis.fetch = Object.assign(serve, {
    preconnect: globalThis.fetch.preconnect,
  });
  const client = createAppQueryClient();
  const app = await openRoot(
    <QueryClientProvider client={client}>
      <WorkspaceChromeProvider value={CHROME}>
        <Dialog />
      </WorkspaceChromeProvider>
    </QueryClientProvider>,
    () => client.isFetching() > 0,
  );
  isOnline = false;
  onlineManager.setOnline(false);
  try {
    await app.press("Let in");
    expect(app.textOf("error")).toBe(
      "The result is unknown. Look here again before you try it a second time.",
    );
    expect(app.textOf("busy")).toBe("free");
  } finally {
    onlineManager.setOnline(true);
  }
});
