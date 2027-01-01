import {
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
  type Mock,
} from "bun:test";
import { NextRequest } from "next/server";
import { POST as changeFile } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/[artefactId]/route";
import { POST as sendSmallFile } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/route";
import { POST as closeUpload } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/uploads/close/route";
import { POST as startUpload } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/uploads/route";
import * as api from "../src/lib/api-client";
import { createChatMemory, type ChatScope } from "../src/lib/chat-memory";
import { createFileSending } from "../src/lib/file-sending";
import { browserFileEffects, sendWithFiles } from "../src/lib/file-upload";
import { createLargeUploads, type BytesAnswer } from "../src/lib/large-upload";
import { browserLargeUploadEffects } from "../src/lib/large-upload-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { createPendingSubmission } from "../src/lib/pending-send";
import * as auth from "../src/lib/supabase-server";
import { workspaceIdsForPage } from "../src/lib/workspace-shell";

const WORKSPACE = crypto.randomUUID();
const ALICE = crypto.randomUUID();
const OFFICE = crypto.randomUUID();
const office: ChatScope = {
  workspaceId: WORKSPACE,
  workspaceSlug: "northwind",
  participantId: ALICE,
  conversationId: OFFICE,
  label: "#office",
  href: "/w/northwind/channels/office",
};
const FILM_BYTES = 5_000_000;
const APP = "/api/workspaces/northwind/artefacts";
const API = "/v1/artefacts";
const refusal = (code: string, message: string) => ({
  error: { code, message },
});
const NOT_SAVED = refusal("STORAGE_UNAVAILABLE", "Nothing was saved.");
const NOBODY_KNOWS = refusal("STORAGE_UNAVAILABLE", "Nobody knows it.");
const NO_CHAT = refusal("CONVERSATION_UNAVAILABLE", "No such chat.");

const LOST_ANSWERS = {
  "the line breaks": () => {
    throw new TypeError("fetch failed");
  },
  "the API does not know the end": () =>
    Response.json(NOBODY_KNOWS, { status: 504 }),
  "a proxy gives up with its own page": () =>
    new Response("<html>504 Gateway Time-out</html>", { status: 504 }),
  "the API of the last release does not know the end": () =>
    Response.json(NOBODY_KNOWS, { status: 503 }),
} as const;

interface Server {
  access: "member" | "left the chat" | "left the workspace";
  line: "whole" | "busy" | keyof typeof LOST_ANSWERS;
  isOldApi: boolean;
  readonly files: Set<string>;
}

const keyOf = (body: unknown): string => {
  const text =
    body instanceof ArrayBuffer ? new TextDecoder().decode(body) : String(body);
  const found = /idempotencyKey"(?:\r\n\r\n|:")([^"\r]+)/.exec(text);
  return found?.[1] ?? "";
};

const settle = async () => {
  for (let turn = 0; turn < 60; turn += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

function createServer() {
  const ids = new Map<string, string>();
  const server: Server = {
    access: "member",
    line: "whole",
    isOldApi: false,
    files: new Set(),
  };
  const save = (key: string): string => {
    const id = ids.get(key) ?? crypto.randomUUID();
    ids.set(key, id);
    server.files.add(id);
    return id;
  };
  const answerAsApi = (path: string, body: unknown): Response => {
    const isMember = server.access === "member";
    const id = ids.get(keyOf(body)) ?? null;
    if (path === `${API}/uploads/close`)
      return Response.json({
        storedArtefactId: isMember ? id : null,
        ...(server.isOldApi ? {} : { isMember }),
      });
    if (!isMember) return Response.json(NO_CHAT, { status: 404 });
    if (path === `${API}/uploads`)
      return Response.json(
        id === null
          ? {
              state: "open",
              uploadUrl: "https://api.example/upload",
              secret: keyOf(body),
              expiresAt: "2026-12-27T12:00:00.000Z",
            }
          : {
              state: "stored",
              artefactId: id,
              versionId: id,
              filename: "a file",
              sizeBytes: 1,
              scanStatus: "clean",
            },
      );
    if (path === `${API}/revoke`) {
      const artefactId = /"artefactId":"([^"]+)"/.exec(String(body))?.[1] ?? "";
      server.files.delete(artefactId);
      return Response.json({
        artefactId,
        versionId: null,
        versionNumber: null,
        revokedAt: "2026-12-27T12:00:00.000Z",
        replayed: false,
      });
    }
    if (server.line === "busy")
      return Response.json(NOT_SAVED, {
        status: 503,
        headers: { "Retry-After": "5" },
      });
    save(keyOf(body));
    return server.line === "whole"
      ? Response.json({}, { status: 201 })
      : LOST_ANSWERS[server.line]();
  };
  const answerAsApp = (path: string, init: RequestInit) => {
    const request = new NextRequest(getCanonicalWebOrigin() + path, {
      ...(init.method === undefined ? {} : { method: init.method }),
      ...(init.body === undefined || init.body === null
        ? {}
        : { body: init.body }),
      headers: {
        ...Object.fromEntries(new Headers(init.headers)),
        origin: getCanonicalWebOrigin(),
      },
    });
    const workspaceSlug = "northwind";
    const params = Promise.resolve({ workspaceSlug });
    if (path === APP) return sendSmallFile(request, { params });
    if (path === `${APP}/uploads`) return startUpload(request, { params });
    if (path === `${APP}/uploads/close`)
      return closeUpload(request, { params });
    const artefactId = path.slice(APP.length + 1);
    return changeFile(request, {
      params: Promise.resolve({ workspaceSlug, artefactId }),
    });
  };
  return {
    server,
    save,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const { pathname } = new URL(String(input), "https://app.example");
      return pathname.startsWith(API)
        ? answerAsApi(pathname, init.body)
        : answerAsApp(pathname, init);
    },
  };
}

function openChat(afterLastByte: () => void = () => undefined) {
  const { server, save, fetch } = createServer();
  globalThis.fetch = Object.assign(fetch, {
    preconnect: savedFetch.preconnect,
  });
  sessionOf.mockResolvedValue({
    authenticated: true,
    userId: ALICE,
    accessToken: "token",
    email: "alice@example.test",
  });
  workspacesOf.mockImplementation(async () => ({
    ok: true,
    status: 200,
    data: {
      workspaces:
        server.access === "left the workspace"
          ? []
          : [
              {
                workspaceSlug: "northwind",
                workspaceId: WORKSPACE,
                participantId: ALICE,
                workspaceName: "Northwind",
                role: "member",
              },
            ],
    },
  }));
  const notes: string[] = [];
  let now = 0;
  const wait = async (ms: number, signal: AbortSignal) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!signal.aborted) now += ms;
  };
  const large = createLargeUploads({
    ...browserLargeUploadEffects,
    sendBytes: async ({ secret }, file, onSent): Promise<BytesAnswer> => {
      onSent(file.size);
      const id = save(secret);
      if (server.line === "whole")
        return { kind: "stored", stored: { artefactId: id, versionId: id } };
      afterLastByte();
      return { kind: "broken" };
    },
    wait: (ms, signal) =>
      ms >= 60_000 ? new Promise(() => undefined) : wait(ms, signal),
    now: () => now,
    page: {
      isVisible: () => true,
      isOnline: () => true,
      savesData: () => false,
      subscribe: () => () => undefined,
      keepAwake: () => () => undefined,
    },
  });
  const files = createFileSending({
    ...browserFileEffects,
    upload: (scope, chosen, key, person, inParts) =>
      chosen.file.size === FILM_BYTES
        ? large.send(
            { scope, file: chosen.file, name: chosen.name, key },
            { stop: inParts.stop, person },
            inParts.tell,
          )
        : browserFileEffects.upload(scope, chosen, key, person, inParts),
    readScans: async () => ({ kind: "no-answer" }),
    tellNotTakenBack: ({ label }, { name }) =>
      notes.push(`${name} can still be in ${label}`),
    wait,
  });
  const memory = createChatMemory({
    send: sendWithFiles(files, async () => ({ kind: "stopped" })),
    dropFiles: files.takeBack,
    keepFilesAfterAll: files.keepAfterAll,
    nameFiles: files.name,
    forgetFiles: files.clear,
    refreshFeed: () => undefined,
    tellRefused: () => notes.push("the message did not go out"),
    tellFailedElsewhere: () => undefined,
    forgetFailedElsewhere: () => undefined,
    leave: () => undefined,
  });
  const reasonOf = () => {
    const progress = files.getProgress("a");
    return progress.kind === "failed" ? progress.reason : progress.kind;
  };
  return {
    server,
    memory,
    notes,
    reasonOf,
    send: async (name: string, sizeBytes: number) => {
      memory.write(
        office,
        createPendingSubmission({
          idempotencyKey: "message",
          conversationId: OFFICE,
          channelSlug: "office",
          channelName: "Office",
          text: "The trip",
          files: [
            {
              id: "a",
              name,
              file: new File([new Uint8Array(sizeBytes)], name),
              refusal: null,
            },
          ],
        }),
        "7",
      );
      await settle();
    },
    stop: async () => {
      memory.stop(office, "message");
      await settle();
    },
    remove: async () => {
      memory.remove(office, "message");
      await settle();
    },
  };
}

const savedFetch = globalThis.fetch;
const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
let sessionOf: Mock<typeof auth.getAccessToken>;
let workspacesOf: Mock<typeof api.listWorkspaces>;

beforeEach(() => {
  sessionOf = spyOn(auth, "getAccessToken");
  workspacesOf = spyOn(api, "listWorkspaces");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://app.example" } },
  });
});

afterEach(() => {
  sessionOf.mockRestore();
  workspacesOf.mockRestore();
  globalThis.fetch = savedFetch;
  if (savedWindow === undefined) Reflect.deleteProperty(globalThis, "window");
  else Object.defineProperty(globalThis, "window", savedWindow);
});

const UNKNOWN =
  "Nech does not know if this file arrived. It is safe to try again";
const LINES = Object.keys(LOST_ANSWERS).filter(
  (line): line is keyof typeof LOST_ANSWERS => line in LOST_ANSWERS,
);
const LOSSES = ["left the chat", "left the workspace"] as const;

describe("A file whose answer got lost", () => {
  test("[control:lost-file-then-chat] a person who loses the chat before the app asks again reads a note with the file and the chat", async () => {
    for (const access of LOSSES) {
      const chat = openChat(() => {
        chat.server.access = access;
      });
      chat.server.line = "the line breaks";
      await chat.send("trip.mp4", FILM_BYTES);
      expect([...chat.notes].sort()).toEqual([
        "the message did not go out",
        "trip.mp4 can still be in #office",
      ]);
      expect(chat.server.files.size).toBe(1);
    }
  });

  const sizes = [
    ["trip.mp4", FILM_BYTES],
    ["offer.txt", 5],
  ] as const;
  async function unanswered(name: string, sizeBytes: number) {
    const chat = openChat();
    chat.server.line = "the line breaks";
    const whole = globalThis.fetch;
    if (sizeBytes === FILM_BYTES)
      globalThis.fetch = Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          if (chat.server.files.size > 0) throw new TypeError("no line");
          return whole(input, init);
        },
        { preconnect: savedFetch.preconnect },
      );
    await chat.send(name, sizeBytes);
    expect(chat.reasonOf()).toBe(UNKNOWN);
    globalThis.fetch = whole;
    return chat;
  }

  for (const [name, sizeBytes] of sizes)
    test(`a failed read or a new address keeps ${name} until a complete list confirms loss`, async () => {
      const chat = await unanswered(name, sizeBytes);
      const check = async () => {
        chat.memory.setWorkspaces(await workspaceIdsForPage("token"));
        await settle();
      };
      for (const status of [404, 409, 500, 503, 504]) {
        workspacesOf.mockResolvedValueOnce({
          ok: false,
          status,
          code: "STORAGE_UNAVAILABLE",
          message: "Unavailable",
        });
        await check();
      }
      workspacesOf.mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          workspaces: [
            {
              workspaceSlug: "renamed",
              workspaceId: WORKSPACE,
              participantId: ALICE,
              workspaceName: "Northwind",
              role: "member",
            },
          ],
        },
      });
      await check();
      expect(chat.notes).toEqual([]);
      expect(chat.memory.getOutbox(office)).toHaveLength(1);
      chat.server.access = "left the workspace";
      await check();
      expect(chat.notes).toEqual([
        "the message did not go out",
        `${name} can still be in #office`,
      ]);
      expect(chat.memory.getDraft(office).text).toBe("The trip");
    });

  test("[control:lost-file-then-delete] Delete gives the note when the person lost the chat after the tile said that nobody knows", async () => {
    for (const access of LOSSES)
      for (const [name, sizeBytes] of sizes) {
        const chat = await unanswered(name, sizeBytes);
        chat.server.access = access;
        await chat.remove();
        expect(chat.notes).toEqual([`${name} can still be in #office`]);
        expect(chat.server.files.size).toBe(1);
      }
  });

  for (const line of LINES)
    test(`[control:lost-file-taken-back] Stop and Delete take back a small file when ${line}`, async () => {
      for (const isOldApi of [false, true]) {
        const chat = openChat();
        chat.server.line = line;
        chat.server.isOldApi = isOldApi;
        void chat.send("offer.txt", 5);
        while (chat.server.files.size === 0)
          await new Promise((resolve) => setTimeout(resolve, 0));
        await chat.stop();
        await chat.remove();
        expect(chat.server.files.size).toBe(0);
        expect(chat.notes).toEqual([]);
      }
    });

  test("[control:lost-file-never-there] a file that nobody stored gets no note", async () => {
    for (const refuse of [
      (chat: ReturnType<typeof openChat>) => {
        chat.server.line = "busy";
      },
      () => {
        sessionOf.mockResolvedValue({
          authenticated: false,
          reason: "auth_unavailable",
        });
      },
      () => {
        workspacesOf.mockResolvedValue({
          ok: false,
          status: 503,
          code: "STORAGE_UNAVAILABLE",
          message: "no list",
        });
      },
      () => {
        workspacesOf.mockResolvedValue({
          ok: false,
          status: 502,
          code: "STORAGE_UNAVAILABLE",
          message: "no answer",
        });
      },
    ]) {
      const chat = openChat();
      refuse(chat);
      await chat.send("offer.txt", 5);
      expect(chat.reasonOf()).toBe("Nech did not get this file");
      await chat.remove();
      expect(chat.notes).toEqual([]);
      expect(chat.server.files.size).toBe(0);
    }
  });
});
