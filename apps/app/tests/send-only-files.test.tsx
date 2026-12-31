import { describe, expect, spyOn, test } from "bun:test";
import type {
  AgentReportDto,
  ArtefactRefBlockDto,
  SendMessageInputDto,
} from "@nech/contracts";
import { toast } from "@nech/ui";
import { QueryClient } from "@tanstack/react-query";
import { NextRequest } from "next/server";
import { POST as postMessage } from "../src/app/api/workspaces/[workspaceSlug]/messages/route";
import {
  ChatMemoryProvider,
  useChatMemory,
} from "../src/components/chat-memory-provider";
import { lossWords } from "../src/components/chrome/sign-out-question";
import { shareThreadRootsOf } from "../src/components/contacts/share-model";
import { UnsentMessage } from "../src/components/feed/unsent-message";
import { keepPresentFiles } from "../src/components/guest/guest-messages-panel";
import { ReportDetail } from "../src/components/home/report-detail";
import { describeThreadMessage } from "../src/components/memory/memory-model";
import { HandoffPackage } from "../src/components/work/handoff-package";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import * as api from "../src/lib/api-client";
import {
  createChatMemory,
  type ChatMemory,
  type ChatScope,
  type SendOutcome,
} from "../src/lib/chat-memory";
import * as fileSending from "../src/lib/file-sending";
import { browserFileEffects, sendWithFiles } from "../src/lib/file-upload";
import { createItemMemory } from "../src/lib/item-memory";
import { parseGetHandoffResponse } from "../src/lib/m4-client-model";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { hasContentWithout } from "../src/lib/outbox";
import {
  createPendingSubmission,
  toRetrySendInput,
} from "../src/lib/pending-send";
import { sendChatMessage } from "../src/lib/send-message";
import * as auth from "../src/lib/supabase-server";
import {
  composeShellMessage,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const id = (n: number) =>
  `70000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [WORKSPACE, CHAT, ALICE, CODEX, VERSION, ROOT] = [
  id(1),
  id(2),
  id(3),
  id(4),
  id(5),
  id(6),
];
const AT = "2026-12-26T09:00:00.000Z";
const CHANNEL = {
  groupPath: null,
  conversationId: CHAT,
  slug: "shop",
  name: "Shop",
  purpose: "",
  kind: "public_channel",
  lastSequence: "1",
  lastReadSequence: "1",
  unreadCount: 0,
  unreadMentionCount: 0,
  instructionVersion: 0,
  archivedAt: null,
  viewerRole: "owner",
} as const;
const VIEW: WorkspaceShellView = {
  workspace: { id: WORKSPACE, slug: "northwind", name: "Northwind" },
  viewer: {
    participantId: ALICE,
    handle: "alice",
    displayName: "Alice",
    kind: "human",
    role: "owner",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [CHANNEL],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: CHANNEL,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};
const OFFICE: ChatScope = {
  workspaceId: WORKSPACE,
  workspaceSlug: "northwind",
  participantId: ALICE,
  conversationId: CHAT,
  label: "#shop",
  href: "/w/northwind/channels/shop",
};
const fileBlock = (filename: string): ArtefactRefBlockDto => ({
  type: "artefact_ref",
  artefactId: id(7),
  versionId: VERSION,
  versionNumber: 1,
  filename,
  detectedMimeType: "application/pdf",
  sizeBytes: 10,
  sha256: "a".repeat(64),
});
const chosen = (name: string) => ({
  id: name,
  file: new File(["x"], name),
  name,
  refusal: null,
});
const messageWith = (
  ...blocks: readonly [ArtefactRefBlockDto, ...ArtefactRefBlockDto[]]
): WebConversationMessage => ({
  status: "live",
  id: ROOT,
  conversationId: CHAT,
  senderParticipantId: CODEX,
  senderDisplayName: "Codex",
  senderHandle: "codex",
  sequence: "7",
  postedAt: AT,
  threadRootMessageId: null,
  broadcastToChannel: false,
  replyCount: 0,
  latestReplyAt: null,
  revisionCount: 0,
  editedAt: null,
  deletedAt: null,
  kind: "message",
  requestId: null,
  handoffId: null,
  knowledgeRequestId: null,
  correlationId: null,
  causationId: null,
  latestReply: null,
  mentions: [],
  blocks,
});
const pendingWith = (
  change: Partial<Parameters<typeof createPendingSubmission>[0]>,
) =>
  createPendingSubmission({
    idempotencyKey: "key",
    conversationId: CHAT,
    channelSlug: "shop",
    channelName: "Shop",
    text: "",
    ...change,
  });

async function withFetch<T>(
  answer: (url: string, body: unknown) => Response,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      answer(
        String(input),
        typeof init?.body === "string" ? JSON.parse(init.body) : null,
      ),
    { preconnect: original.preconnect },
  );
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

describe("a message with only files goes out", () => {
  test("[control:message-files-compose] a new file or a file of the chat is enough, and nothing at all is not", () => {
    const compose = (options: Parameters<typeof composeShellMessage>[3]) =>
      composeShellMessage(VIEW, " \n ", "key", options);
    expect(compose({ hasNewFiles: true })).toEqual({
      ok: true,
      input: { conversationId: CHAT, idempotencyKey: "key", blocks: [] },
    });
    expect(compose({ artefactVersionIds: [VERSION] })).toEqual({
      ok: true,
      input: {
        conversationId: CHAT,
        idempotencyKey: "key",
        blocks: [],
        artefactVersionIds: [VERSION],
      },
    });
    for (const options of [{}, { hasNewFiles: false, artefactVersionIds: [] }])
      expect(compose(options)).toEqual({
        ok: false,
        reason: "Enter a message before sending.",
      });
    expect(
      composeShellMessage(VIEW, "Look", "key", { hasNewFiles: true }),
    ).toMatchObject({
      ok: true,
      input: { blocks: [{ type: "text", text: "Look" }] },
    });
  });

  test("[control:message-files-no-text-block] the message has no text block, and a text of a different message has one", () => {
    expect(
      toRetrySendInput(pendingWith({ artefactVersionIds: [VERSION] })),
    ).toEqual({
      conversationId: CHAT,
      idempotencyKey: "key",
      blocks: [],
      artefactVersionIds: [VERSION],
    });
    expect(toRetrySendInput(pendingWith({ text: "Look" })).blocks).toEqual([
      { type: "text", text: "Look" },
    ]);
  });

  test("[control:message-files-send-without] a message can go without a file only when a text or a different file stays", () => {
    const [a, b] = [chosen("a.csv"), chosen("b.csv")];
    expect(hasContentWithout(pendingWith({ files: [a] }), [a])).toBe(false);
    expect(hasContentWithout(pendingWith({ files: [a, b] }), [a, b])).toBe(
      false,
    );
    expect(hasContentWithout(pendingWith({ files: [a, b] }), [a])).toBe(true);
    expect(
      hasContentWithout(pendingWith({ text: "Look", files: [a] }), [a]),
    ).toBe(true);
    expect(
      hasContentWithout(
        pendingWith({ files: [a], artefactVersionIds: [VERSION] }),
        [a],
      ),
    ).toBe(true);
  });

  test("[control:message-files-unsent] an unsent message without a text shows its files and no empty paragraph", () => {
    const show = (text: string) =>
      renderPage(
        <ChatMemoryProvider>
          <UnsentMessage
            entry={{
              submission: pendingWith({ text, files: [chosen("a.csv")] }),
              afterSequence: "1",
              status: { kind: "failed", reason: "Not now." },
              mayHaveArrived: false,
              mayFilesHaveArrived: false,
            }}
            retriedCount={1}
            isBehindFiles={false}
            onRetry={() => {}}
            onDelete={() => {}}
            onStop={() => {}}
            onStopLeaves={() => {}}
            onSendWithout={() => {}}
          />
        </ChatMemoryProvider>,
      );
    const bare = show("");
    expect(bare).toContain("a.csv");
    expect(bare).toContain("Retry");
    expect(bare).toContain("Delete");
    expect(bare).not.toContain("whitespace-pre-wrap");
    expect(show("Look")).toContain("whitespace-pre-wrap");
  });
});

function failed(outcome: SendOutcome) {
  if (outcome.kind !== "failed") throw new Error(outcome.kind);
  return outcome;
}

describe("the API of the last release", () => {
  const send = (text: string, message: string): Promise<SendOutcome> =>
    withFetch(
      () =>
        Response.json(
          { error: { code: "INVALID_INPUT", message } },
          { status: 400 },
        ),
      () =>
        sendChatMessage(
          OFFICE,
          pendingWith({ text, artefactVersionIds: [VERSION] }),
        ),
    );

  test("[control:message-files-old-api] a refusal with no cause names the next step for a message without a text, and each other cause shows", async () => {
    const reasonOf = async (...args: Parameters<typeof send>) => {
      const { reason, ...rest } = failed(await send(...args));
      expect(rest).toEqual({ kind: "failed", mayHaveArrived: false });
      return reason;
    };
    for (const nothing of [
      "invalid request payload",
      "conversationId, idempotencyKey, and non-empty text blocks are required",
    ]) {
      expect(await reasonOf("", nothing)).toBe(
        "Nech takes no message without a text now. Retry in a few minutes, or delete it and write a new one with a text.",
      );
      expect(await reasonOf("Look", nothing)).toBe(nothing);
    }
    expect(await reasonOf("", "a file is too large")).toBe(
      "a file is too large",
    );
  });
});

describe("a file of the message that is gone", () => {
  const NEW_VERSION = id(10);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  function setup(isRevoked = () => false) {
    const uploads: string[] = [];
    const calls: unknown[] = [];
    const files = fileSending.createFileSending({
      upload: async (_scope, { name }, key) => {
        uploads.push(key);
        return {
          kind: "stored",
          stored: { artefactId: name, versionId: NEW_VERSION },
        };
      },
      lookForFile: async () => ({ kind: "unknown" }),
      readScans: async () => ({
        kind: "read",
        scans: new Map([
          [
            NEW_VERSION,
            { scanStatus: "clean", scanVerdict: null, revoked: isRevoked() },
          ],
        ]),
      }),
      takeBack: async (_scope, { artefactId }) => {
        calls.push(`take back ${artefactId}`);
        return true;
      },
      tellNotTakenBack: (_scope, { name }) => calls.push(`still there ${name}`),
      wait: async () => undefined,
    });
    const memory = createChatMemory({
      send: sendWithFiles(files, sendChatMessage),
      dropFiles: files.takeBack,
      keepFilesAfterAll: () => undefined,
      nameFiles: files.name,
      forgetFiles: files.clear,
      refreshFeed: () => undefined,
      tellRefused: () => calls.push("no access"),
      tellFailedElsewhere: () => undefined,
      forgetFailedElsewhere: () => undefined,
      leave: () => undefined,
    });
    const show = () => {
      const [entry] = memory.getOutbox(OFFICE);
      if (entry === undefined) throw new Error("The message left the outbox");
      const store = spyOn(fileSending, "createFileSending").mockReturnValue(
        files,
      );
      try {
        return renderPage(
          <UnsentMessage
            entry={entry}
            retriedCount={1}
            isBehindFiles={false}
            onRetry={() => {}}
            onDelete={() => {}}
            onStop={() => {}}
            onStopLeaves={() => {}}
            onSendWithout={() => {}}
          />,
        );
      } finally {
        store.mockRestore();
      }
    };
    const sendAndLeave = async (change: Parameters<typeof pendingWith>[0]) => {
      const close = memory.openChat(OFFICE);
      memory.write(OFFICE, pendingWith(change), "1");
      await settle();
      close();
      await settle();
    };
    return { memory, calls, uploads, show, sendAndLeave };
  }

  const gone = () =>
    Response.json(
      {
        error: {
          code: "ARTEFACT_UNAVAILABLE",
          message: "machine words",
        },
      },
      { status: 404 },
    );
  const sent = () =>
    Response.json(
      {
        id: ROOT,
        conversationId: CHAT,
        sequence: "8",
        postedAt: AT,
        inboxCount: 0,
        replayed: false,
        threadRootMessageId: null,
        broadcastToChannel: false,
        mentionParticipantIds: [],
      },
      { status: 201 },
    );

  test.each(["Send without", "Retry", "Delete"])(
    "[control:message-files-revoked-upload] a closed upload after one Retry, then %s",
    async (action) => {
      let revoked = false;
      const { memory, show, sendAndLeave, calls, uploads } = setup(
        () => revoked,
      );
      const file = chosen("a.jpg");
      const text = action === "Send without" ? "Look" : "";
      const posts: unknown[] = [];
      await withFetch(
        (_url, body) => {
          posts.push(body);
          if (posts.length === 1) return Response.json({}, { status: 503 });
          return revoked ? gone() : sent();
        },
        async () => {
          await sendAndLeave({ text, files: [file] });
          revoked = true;
          memory.retry(OFFICE, "key");
          await settle();
          const html = show();
          expect(html).toContain(
            "Somebody took this file back, so nobody can open it",
          );
          expect(html).toContain("Not confirmed.");
          expect(html).toContain("Retry");
          expect(html).toContain("Delete");
          if (text === "") expect(html).not.toContain("Send without");
          else expect(html).toContain("Send without a.jpg");
          revoked = false;
          if (action === "Send without")
            memory.sendWithout(OFFICE, "key", [file]);
          else if (action === "Retry") memory.retry(OFFICE, "key");
          else memory.remove(OFFICE, "key");
          await settle();
          expect(calls).toEqual([]);
          expect(uploads).toEqual(
            action === "Retry" ? ["a.jpg:0", "a.jpg:1"] : ["a.jpg:0"],
          );
          if (action === "Delete") expect(memory.getOutbox(OFFICE)).toEqual([]);
          else expect(memory.getOutbox(OFFICE)[0]?.status.kind).toBe("sent");
          if (action === "Send without")
            expect(posts[2]).toEqual({
              conversationId: CHAT,
              idempotencyKey: "key",
              blocks: [{ type: "text", text }],
            });
        },
      );
    },
  );

  test("[control:message-files-keep-chat] a revoked upload never offers to remove the good file from the chat", async () => {
    let revoked = false;
    const { memory, show, sendAndLeave } = setup(() => revoked);
    await withFetch(
      () => {
        revoked = true;
        return gone();
      },
      async () => {
        await sendAndLeave({
          files: [chosen("a.jpg")],
          artefactVersionIds: [VERSION],
        });
        const html = show();
        expect(html).toContain("Send without a.jpg");
        expect(html).not.toContain("Send without the file from this chat");
        expect(memory.getOutbox(OFFICE)[0]?.mayHaveArrived).toBe(false);
      },
    );
  });

  test("[control:message-files-gone] the message and its new file stay, and the message can go without the files of the chat", async () => {
    const { memory, calls, show, sendAndLeave } = setup();
    await withFetch(
      (_url, body) => {
        calls.push(body);
        return JSON.stringify(body).includes(VERSION) ? gone() : sent();
      },
      async () => {
        await sendAndLeave({
          text: "Look at both",
          artefactVersionIds: [VERSION],
          files: [chosen("photo.csv")],
        });
        expect(calls.slice(1)).toEqual([]);
        expect(show()).toContain(
          "A file of this message is not here any more. Nech can send the message only without that file.",
        );
        expect(show()).toContain("Send without the file from this chat");
        memory.sendWithout(OFFICE, "key", []);
        await settle();
        expect(memory.getOutbox(OFFICE)[0]?.status.kind).toBe("sent");
        expect(calls.slice(1)).toEqual([
          {
            conversationId: CHAT,
            idempotencyKey: "key",
            blocks: [{ type: "text", text: "Look at both" }],
            artefactVersionIds: [NEW_VERSION],
          },
        ]);

        memory.clear();
        await sendAndLeave({ artefactVersionIds: [VERSION, id(11)] });
        expect(show()).toContain(
          "A file of this message is not here any more.",
        );
        expect(show()).not.toContain("Send without");
        memory.clear();
        await sendAndLeave({
          text: "Look",
          artefactVersionIds: [VERSION, id(11)],
        });
        expect(show()).toContain("Send without the 2 files from this chat");
      },
    );
  });
});

describe("a message in a chat that the person lost", () => {
  test("[control:chat-file-notes] a refused message keeps Copy the text beside one file note, and Delete adds to it until dismissal or sign-out", async () => {
    toast.dismiss();
    const upload = spyOn(browserFileEffects, "upload").mockImplementation(
      async (_scope, { id }) => ({
        kind: "stored",
        stored: { artefactId: id, versionId: id },
      }),
    );
    const scans = spyOn(browserFileEffects, "readScans").mockResolvedValue({
      kind: "no-access",
    });
    const revoke = spyOn(browserFileEffects, "takeBack").mockResolvedValue(
      false,
    );
    const wait = spyOn(browserFileEffects, "wait").mockResolvedValue(undefined);
    const memories: ChatMemory[] = [];
    function Reader() {
      memories.push(useChatMemory());
      return null;
    }
    try {
      renderPage(<Reader />);
      const [memory] = memories;
      if (!memory) throw new Error("Missing chat memory");
      const send = async (key: string, names: string[]) => {
        memory.write(
          OFFICE,
          pendingWith({
            idempotencyKey: key,
            text: "The offer",
            files: names.map(chosen),
          }),
          "1",
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await send("first", ["offer.csv", "plan.csv", "prices.csv"]);
      expect(
        toast
          .toasts()
          .slice(0, 3)
          .map(({ action }) => action?.label),
      ).toContain("Copy the text");
      expect(toast.toasts()).toHaveLength(2);
      const fileNote = () =>
        toast
          .toasts()
          .find(({ title }) => String(title).includes("can still be in"));
      const first = fileNote();
      if (!first) throw new Error("Missing file note");
      expect(first.title).toBe(
        "offer.csv, plan.csv, and prices.csv can still be in #shop",
      );
      const close = memory.openChat(OFFICE);
      const remove = async (name: string) => {
        await send(name, [name]);
        memory.remove(OFFICE, name);
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      await remove("trip.csv");
      expect(toast.toasts()).toHaveLength(2);
      expect(fileNote()?.id).toBe(first.id);
      expect(fileNote()?.title).toBe(
        "offer.csv, plan.csv, prices.csv, and trip.csv can still be in #shop",
      );
      toast.dismiss(first.id);
      await remove("invoice.csv");
      expect(fileNote()?.title).toBe("invoice.csv can still be in #shop");
      memory.clear();
      expect(fileNote()).toBeUndefined();
      await remove("order.csv");
      expect(fileNote()?.title).toBe("order.csv can still be in #shop");
      close();
    } finally {
      toast.dismiss();
      upload.mockRestore();
      scans.mockRestore();
      revoke.mockRestore();
      wait.mockRestore();
    }
  });

  test("[control:message-files-refused-note] the note names the files of the message, with a text and without one", async () => {
    const memories: ChatMemory[] = [];
    const Reader = () => {
      memories.push(useChatMemory());
      return null;
    };
    renderPage(
      <ChatMemoryProvider>
        <Reader />
      </ChatMemoryProvider>,
    );
    const [memory] = memories;
    if (memory === undefined) throw new Error("the page has no chat memory");
    const note = spyOn(toast, "error").mockReturnValue("note");
    const loseWith = async (
      change: Parameters<typeof pendingWith>[0],
      mayHaveArrived = false,
    ): Promise<unknown> => {
      note.mockClear();
      memory.write(OFFICE, pendingWith(change), "1", mayHaveArrived);
      while (note.mock.calls.length === 0)
        await new Promise((resolve) => setTimeout(resolve, 0));
      const [title, options] = note.mock.calls[0] ?? [];
      return [title, options?.description, options?.action?.label];
    };
    const title = "Nech did not send your message to #shop";
    try {
      await withFetch(
        () =>
          Response.json(
            { error: { code: "CONVERSATION_UNAVAILABLE", message: "gone" } },
            { status: 404 },
          ),
        async () => {
          expect(
            await loseWith({
              files: [chosen("offer.csv"), chosen("plan.csv")],
            }),
          ).toEqual([
            title,
            "You cannot write there any more. Your files: offer.csv, plan.csv.",
            undefined,
          ]);
          expect(
            await loseWith({ text: "Look", files: [chosen("trip.csv")] }),
          ).toEqual([
            title,
            "You cannot write there any more. Your file: trip.csv. Your text: Look",
            "Copy the text",
          ]);
          expect(await loseWith({ text: "Look" })).toEqual([
            title,
            "You cannot write there any more. Your text: Look",
            "Copy the text",
          ]);
          const unknown = "Nech does not know if your message to #shop arrived";
          expect(await loseWith({ text: "Look" }, true)).toEqual([
            unknown,
            "You cannot write there any more. Your text: Look",
            "Copy the text",
          ]);
          expect(await loseWith({ files: [chosen("trip.csv")] }, true)).toEqual(
            [
              unknown,
              "You cannot write there any more. Your file: trip.csv.",
              undefined,
            ],
          );
        },
      );
    } finally {
      note.mockRestore();
    }
  });
});

describe("the question before a sign-out", () => {
  test("[control:message-files-sign-out-words] it says what happens to an unsent message, also when that message has no text", () => {
    const DELETED = [
      "1 message did not go out yet. When you sign out, Nech deletes it and tries to take its files back.",
      "2 messages did not go out yet. When you sign out, Nech deletes them and tries to take their files back.",
    ];
    const UNKNOWN = [
      "Nech does not know if 1 message arrived. After a sign-out, you cannot retry it.",
      "Nech does not know if 2 messages arrived. After a sign-out, you cannot retry them.",
    ];
    const CHOSEN =
      "Files that you chose for a message did not go out yet. Nech forgets them when you sign out.";
    for (const count of [1, 2]) {
      const deleted = DELETED.slice(count - 1, count);
      const unknown = UNKNOWN.slice(count - 1, count);
      const wordsOf = (
        notOut: number,
        unconfirmed: number,
        hasChosenFiles = false,
      ) => lossWords({ notOut, unconfirmed, hasChosenFiles });
      expect(wordsOf(count, 0)).toEqual(deleted);
      expect(wordsOf(0, count)).toEqual(unknown);
      expect(wordsOf(count, 0, true)).toEqual([...deleted, CHOSEN]);
      expect(wordsOf(count, count, true)).toEqual([
        ...deleted,
        ...unknown,
        CHOSEN,
      ]);
    }
  });
});

describe("the page of a guest", () => {
  test("[control:message-files-guest-selection] a selected file that left the list does not go out", () => {
    const list = [{ versionId: "offer" }, { versionId: "plan" }];
    expect(keepPresentFiles(["offer", "gone"], list)).toEqual(["offer"]);
    expect(keepPresentFiles(["plan", "offer"], list)).toEqual([
      "offer",
      "plan",
    ]);
    expect(keepPresentFiles(["offer"], [])).toEqual([]);
  });
});

describe("the route of the app", () => {
  test("[control:message-files-route] it takes an empty list of blocks only with a file", async () => {
    const session = spyOn(auth, "getAccessToken").mockResolvedValue({
      authenticated: true,
      userId: ALICE,
      accessToken: "local",
      email: "alice@example.test",
    });
    const found = spyOn(api, "listWorkspaces").mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        workspaces: [
          {
            workspaceSlug: "northwind",
            workspaceId: WORKSPACE,
            participantId: ALICE,
            workspaceName: "Northwind",
            role: "owner",
          },
        ],
      },
    });
    const reached: unknown[] = [];
    const post = async (input: Partial<SendMessageInputDto>) => {
      const response = await postMessage(
        new NextRequest(
          `${getCanonicalWebOrigin()}/api/workspaces/northwind/messages`,
          {
            method: "POST",
            headers: { origin: getCanonicalWebOrigin() },
            body: JSON.stringify({
              conversationId: CHAT,
              idempotencyKey: "key",
              ...input,
            }),
          },
        ),
        { params: Promise.resolve({ workspaceSlug: "northwind" }) },
      );
      return response.status;
    };
    try {
      await withFetch(
        (_url, body) => {
          reached.push(body);
          return Response.json(
            { error: { code: "CONFLICT", message: "reached" } },
            { status: 409 },
          );
        },
        async () => {
          expect([
            await post({
              blocks: [{ type: "text", text: "Internal" }],
              syncExternal: false,
            }),
            await post({ blocks: [], artefactVersionIds: [VERSION] }),
            await post({ blocks: [] }),
            await post({ blocks: [], artefactVersionIds: [] }),
            await post({ artefactVersionIds: [VERSION] }),
            await post({
              blocks: [{ type: "text", text: "" }],
              artefactVersionIds: [VERSION],
            }),
          ]).toEqual([409, 409, 400, 400, 400, 400]);
        },
      );
    } finally {
      session.mockRestore();
      found.mockRestore();
    }
    expect(reached).toEqual([
      {
        conversationId: CHAT,
        idempotencyKey: "key",
        blocks: [{ type: "text", text: "Internal" }],
        syncExternal: false,
      },
      {
        conversationId: CHAT,
        syncExternal: true,
        idempotencyKey: "key",
        blocks: [],
        artefactVersionIds: [VERSION],
      },
    ]);
  });
});

describe("a reader of a message without a text", () => {
  const ONE = messageWith(fileBlock("offer.pdf"));
  const TWO = messageWith(fileBlock("offer.pdf"), fileBlock("plan.pdf"));

  test("[control:message-files-share] the list of threads to share names the file", () => {
    expect(shareThreadRootsOf([ONE, TWO], CHAT)).toEqual([
      { id: ROOT, label: "Codex · offer.pdf" },
      { id: ROOT, label: "Codex · 2 files" },
    ]);
  });

  test("[control:message-files-memory] a message in the list for a fact has the name of its file, and the body of the fact stays empty", () => {
    expect([ONE, TWO].map(describeThreadMessage)).toEqual([
      { name: "offer.pdf", text: "" },
      { name: "2 files", text: "" },
    ]);
    expect(
      describeThreadMessage({
        blocks: [
          { type: "text", text: " The offer " },
          { type: "text", text: "of today" },
          fileBlock("offer.pdf"),
        ],
      }),
    ).toEqual({
      name: "The offer  of today",
      text: "The offer  of today",
    });
  });

  test("[control:message-files-home] the box of Home names the file when the newest message has no text", () => {
    const report: AgentReportDto = {
      rootMessageId: ROOT,
      ai: {
        participantId: CODEX,
        displayName: "Codex",
        kind: "agent",
        primaryProvider: "codex",
        ownerParticipantId: ALICE,
        ownerDisplayName: "Alice",
      },
      conversation: {
        conversationId: CHAT,
        kind: "public_channel",
        channelSlug: "shop",
        channelName: "Shop",
        archived: false,
      },
      title: "The offer",
      pullRequest: null,
      stage: "START",
      group: "needs_you",
      need: "mention",
      nextAction: "",
      nextActionIsLabelled: false,
      startedAt: AT,
      newestAt: AT,
    };
    const show = (message: WebConversationMessage) => {
      const client = new QueryClient();
      client.setQueryData(["report-thread", "northwind", ROOT], {
        messages: [message],
        isComplete: true,
      });
      return renderPage(
        <WorkspaceChromeProvider
          value={{
            workspaceSlug: "northwind",
            status: "unavailable",
            outcome: { kind: "not_found" },
          }}
        >
          <ReportDetail
            report={report}
            view={VIEW}
            observedAtMs={Date.parse(AT)}
            headingRef={null}
            drafts={createItemMemory<string>()}
            onClose={() => {}}
            onChanged={() => {}}
          />
        </WorkspaceChromeProvider>,
        client,
      );
    };
    expect(show(ONE)).toContain(">offer.pdf</p>");
    expect(show(TWO)).toContain(">2 files</p>");
  });

  test("[control:message-files-handoff] a message that goes with a handoff names its file", () => {
    const handoff = {
      id: id(8),
      workspaceId: WORKSPACE,
      conversationId: CHAT,
      requestId: null,
      senderParticipantId: CODEX,
      senderDisplayName: "Codex",
      recipientParticipantId: ALICE,
      recipientDisplayName: "Alice",
      status: "open",
      title: "The offer",
      objective: "Send it",
      summary: "It is ready",
      expectedResult: "Sent",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      resultSummary: null,
      originMessageId: null,
      latestMessageId: null,
      closedAt: null,
      createdAt: AT,
      updatedAt: AT,
    };
    const returnConversation = {
      id: CHAT,
      kind: "public_channel",
      slug: "shop",
      name: "Shop",
    };
    const items = [
      {
        itemId: id(9),
        position: 0,
        itemKind: "message",
        redacted: false,
        sourceConversationId: CHAT,
        messageId: ROOT,
        sequence: "7",
        senderParticipantId: CODEX,
        senderDisplayName: "Codex",
        postedAt: AT,
        note: null,
        blocks: [fileBlock("offer.pdf")],
      },
    ];
    const detail = parseGetHandoffResponse({
      handoff,
      returnConversation,
      items,
      transitions: [],
      exports: [],
      manifest: {
        schemaVersion: "nech.handoff.v1",
        handoff,
        returnConversation,
        items,
        transitions: [],
        redactedItemCount: 0,
        memories: [],
      },
      markdown: "# The offer",
    });
    if (detail === undefined) throw new Error("the page refused the handoff");
    expect(
      renderPage(
        <HandoffPackage
          workspaceSlug="northwind"
          detail={detail}
          onChanged={async () => {}}
        />,
      ),
    ).toContain(">offer.pdf</p>");
  });
});
