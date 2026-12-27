import { describe, expect, jest, test } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  GuestGuardrailsBanner,
  type GuestGuardrailsBannerProps,
} from "../src/components/guest/guest-guardrails-banner";
import type { GuestSessionPublicView } from "../src/lib/guest-session-model";
import {
  buildGuestWebMcpTools,
  createWebMcpConfirmationQueue,
  registerGuestWebMcpBridge,
  type WebMcpConfirmationGate,
  type WebMcpConfirmationRequest,
} from "../src/lib/webmcp-guest";
import type {
  WebMcpModelContext,
  WebMcpToolDefinition,
  WebMcpToolManager,
  WebMcpToolManagerTool,
} from "../src/types/webmcp";

const SESSION: GuestSessionPublicView = {
  contactId: "11111111-1111-4111-8111-111111111111",
  participantId: "22222222-2222-4222-8222-222222222222",
  workspaceId: "33333333-3333-4333-8333-333333333333",
  workspaceName: "Acme",
  conversationId: "44444444-4444-4444-8444-444444444444",
  conversationName: "general",
  displayName: "Guest",
  handle: "guest",
  accessMode: "web_view",
  historyMode: "none",
  pinnedThreadRootId: null,
  scopes: ["messages:read", "messages:send"],
  hardExpiresAt: "2026-12-31T12:00:00.000Z",
  state: "active",
  retryAfterSeconds: null,
};

const TOOL_NAMES = [
  "nech_get_channel_context",
  "nech_list_messages",
  "nech_post_message",
];

function guestTools(
  confirmWrite: WebMcpConfirmationGate = async () => true,
  posted: string[] = [],
  scopes: GuestSessionPublicView["scopes"] = SESSION.scopes,
): readonly WebMcpToolDefinition[] {
  const write = (name: string) => async () => {
    posted.push(name);
    return { ok: true };
  };
  return buildGuestWebMcpTools({
    session: { ...SESSION, scopes },
    confirmWrite,
    handlers: {
      getChannelContext: async () => ({ channel: "general" }),
      listMessages: async () => ({ messages: [] }),
      postMessage: async (input) => {
        posted.push(input.text);
        return { ok: true };
      },
      listArtefacts: async () => ({ artefacts: [] }),
      getArtefact: async () => ({ artefact: null }),
      publishArtefact: write("publish"),
      listKnowledgeRequests: async () => ({ requests: [] }),
      askKnowledge: write("ask"),
      answerKnowledge: write("answer"),
    },
  });
}

type Registry = Map<string, readonly unknown[]>;

async function addToRegistry(
  registry: Registry,
  name: string,
  hints: readonly unknown[],
  signal: AbortSignal | undefined,
): Promise<void> {
  signal?.throwIfAborted();
  if (registry.has(name)) {
    throw new DOMException("Duplicate tool name", "InvalidStateError");
  }
  registry.set(name, hints);
  signal?.addEventListener("abort", () => registry.delete(name));
}

function requireSchemas(tool: WebMcpToolManagerTool): void {
  const { inputSchema, outputSchema } = tool.naturalLanguageProperties;
  if (inputSchema.type !== "object" || outputSchema.type !== "object") {
    throw new TypeError("Each schema must be an object schema");
  }
}

function draftHints(tool: WebMcpToolManagerTool): readonly unknown[] {
  const { effectHint, outputTrustHint } =
    tool.naturalLanguageProperties.annotations;
  return [effectHint, outputTrustHint];
}

function booleanHints(
  annotations: WebMcpToolDefinition["annotations"],
): readonly unknown[] {
  return [
    annotations.readOnlyHint === true,
    annotations.consequentialHint === true,
    annotations.untrustedContentHint,
  ];
}

function draftToolManager(registry: Registry): WebMcpToolManager {
  return {
    registerTool: async (tool, options) => {
      requireSchemas(tool);
      await addToRegistry(
        registry,
        tool.name,
        draftHints(tool),
        options?.signal,
      );
    },
  };
}

function chrome161ToolManager(registry: Registry): WebMcpToolManager {
  return {
    registerTool: async (tool, options) => {
      requireSchemas(tool);
      await addToRegistry(
        registry,
        tool.name,
        booleanHints(tool.naturalLanguageProperties.annotations),
        options?.signal,
      );
    },
  };
}

function chromiumMainToolManager(registry: Registry): WebMcpToolManager {
  return {
    registerTool: async (tool) => {
      requireSchemas(tool);
      await addToRegistry(registry, tool.name, draftHints(tool), tool.signal);
    },
  };
}

function modelContext(registry: Registry): WebMcpModelContext {
  return {
    registerTool: (tool, options) =>
      addToRegistry(
        registry,
        tool.name,
        booleanHints(tool.annotations),
        options?.signal,
      ),
  };
}

const DRAFT_HINTS = [
  ["none", "untrusted"],
  ["none", "untrusted"],
  ["consequential", "untrusted"],
];
const BOOLEAN_HINTS = [
  [true, false, true],
  [true, false, true],
  [false, true, true],
];

describe("[control:b13-webmcp-one-surface] page tools register on the first surface only", () => {
  test.each([
    {
      browser: "the draft",
      toolManager: draftToolManager,
      hasDocument: true,
      surface: "tool_manager",
      hints: DRAFT_HINTS,
    },
    {
      browser: "Chrome 161",
      toolManager: chrome161ToolManager,
      hasDocument: true,
      surface: "tool_manager",
      hints: BOOLEAN_HINTS,
    },
    {
      browser: "Chromium main, which ignores the second argument",
      toolManager: chromiumMainToolManager,
      hasDocument: true,
      surface: "tool_manager",
      hints: DRAFT_HINTS,
    },
    {
      browser: "a browser with document.modelContext",
      toolManager: null,
      hasDocument: true,
      surface: "document",
      hints: BOOLEAN_HINTS,
    },
    {
      browser: "a browser with navigator.modelContext",
      toolManager: null,
      hasDocument: false,
      surface: "navigator",
      hints: BOOLEAN_HINTS,
    },
  ])("$browser", async ({ toolManager, hasDocument, surface, hints }) => {
    const registries = {
      tool_manager: new Map<string, readonly unknown[]>(),
      document: new Map<string, readonly unknown[]>(),
      navigator: new Map<string, readonly unknown[]>(),
    };
    const registration = registerGuestWebMcpBridge({
      targetWindow:
        toolManager === null
          ? {}
          : { toolManager: toolManager(registries.tool_manager) },
      targetDocument: hasDocument
        ? { modelContext: modelContext(registries.document) }
        : {},
      targetNavigator: { modelContext: modelContext(registries.navigator) },
      tools: guestTools(),
    });

    const ready: { surface: string; toolNames: readonly string[] } =
      await registration.ready;
    expect(ready).toEqual({ surface, toolNames: TOOL_NAMES });
    expect(
      Object.entries(registries).map(([name, registry]) => [
        name,
        [...registry],
      ]),
    ).toEqual(
      Object.keys(registries).map((name) => [
        name,
        name === surface
          ? TOOL_NAMES.map((tool, index) => [tool, hints[index] ?? []])
          : [],
      ]),
    );

    registration.cleanup();
    expect(Object.values(registries).map((registry) => registry.size)).toEqual([
      0, 0, 0,
    ]);
  });
});

describe("[control:b13-webmcp-refused] only accepted tools are listed", () => {
  test("a rejected promise and a thrown error both leave the tool out", async () => {
    const registration = registerGuestWebMcpBridge({
      targetWindow: {
        toolManager: {
          registerTool: (tool) => {
            if (tool.name === "nech_get_channel_context") {
              throw new TypeError("refused");
            }
            return tool.name === "nech_list_messages"
              ? Promise.reject(new DOMException("refused", "NotAllowedError"))
              : Promise.resolve();
          },
        },
      },
      tools: guestTools(),
    });
    expect(await registration.ready).toEqual({
      surface: "tool_manager",
      toolNames: ["nech_post_message"],
    });
    registration.cleanup();
  });

  test("a surface that refuses each tool is aborted before the next surface starts", async () => {
    const registry: Registry = new Map();
    const refusedSignals: AbortSignal[] = [];
    const abortedAtFallback: boolean[] = [];
    const fallback = modelContext(registry);
    const registration = registerGuestWebMcpBridge({
      targetWindow: {
        toolManager: {
          registerTool: async (tool) => {
            refusedSignals.push(tool.signal);
            throw new TypeError("refused");
          },
        },
      },
      targetDocument: {
        modelContext: {
          registerTool: (tool, options) => {
            abortedAtFallback.push(
              refusedSignals.every((signal) => signal.aborted),
            );
            return fallback.registerTool(tool, options);
          },
        },
      },
      tools: guestTools(),
    });
    expect(await registration.ready).toEqual({
      surface: "document",
      toolNames: TOOL_NAMES,
    });
    expect(abortedAtFallback).toEqual([true, true, true]);
    registration.cleanup();
    expect(registry.size).toBe(0);
  });

  test("one object behind document and navigator is tried once", async () => {
    let calls = 0;
    const shared: WebMcpModelContext = {
      registerTool: async () => {
        calls += 1;
        throw new TypeError("refused");
      },
    };
    const registration = registerGuestWebMcpBridge({
      targetDocument: { modelContext: shared },
      targetNavigator: { modelContext: shared },
      tools: guestTools(),
    });
    expect(await registration.ready).toEqual({
      surface: "declarative_only",
      toolNames: [],
    });
    expect(calls).toBe(3);
  });
});

describe("cleanup of the page tools", () => {
  test("cleanup before ready removes each tool, starts no later surface and leaves no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    const laterRegistry: Registry = new Map();
    const registration = registerGuestWebMcpBridge({
      targetWindow: {
        toolManager: {
          registerTool: (_tool, options) =>
            new Promise<void>((_resolve, reject) => {
              options?.signal?.addEventListener("abort", () =>
                reject(options.signal?.reason),
              );
            }),
        },
      },
      targetDocument: { modelContext: modelContext(laterRegistry) },
      tools: guestTools(),
    });
    registration.cleanup();
    registration.cleanup();
    expect(await registration.ready).toEqual({
      surface: "declarative_only",
      toolNames: [],
    });
    await Bun.sleep(0);
    process.off("unhandledRejection", onUnhandled);
    expect(laterRegistry.size).toBe(0);
    expect(unhandled).toEqual([]);
  });

  test("an older browser that ignores the signal loses each tool that it did not refuse", async () => {
    const registered = new Set<string>();
    const registration = registerGuestWebMcpBridge({
      targetNavigator: {
        modelContext: {
          registerTool: async (tool) => {
            if (tool.name === "nech_list_messages") {
              throw new TypeError("refused");
            }
            registered.add(tool.name);
          },
          unregisterTool: async (name) => {
            registered.delete(name);
            throw new TypeError("no result");
          },
        },
      },
      tools: guestTools(),
    });
    expect([...registered]).toEqual([
      "nech_get_channel_context",
      "nech_post_message",
    ]);
    registration.cleanup();
    expect([...registered]).toEqual([]);
    expect(await registration.ready).toEqual({
      surface: "declarative_only",
      toolNames: [],
    });
  });

  test("a second registration keeps its tools when the first one is cleaned before ready", async () => {
    const registry: Registry = new Map();
    const context: WebMcpModelContext = {
      ...modelContext(registry),
      unregisterTool: (name) => {
        registry.delete(name);
      },
    };
    const targetDocument = { modelContext: context };
    const first = registerGuestWebMcpBridge({
      targetDocument,
      tools: guestTools(),
    });
    first.cleanup();
    const second = registerGuestWebMcpBridge({
      targetDocument,
      tools: guestTools(),
    });
    await first.ready;
    expect(await second.ready).toEqual({
      surface: "document",
      toolNames: TOOL_NAMES,
    });
    expect([...registry.keys()]).toEqual(TOOL_NAMES);
    second.cleanup();
  });
});

function openConfirmations() {
  const posted: string[] = [];
  const shown: Array<WebMcpConfirmationRequest | null> = [];
  const gaps: Array<() => void> = [];
  const queue = createWebMcpConfirmationQueue(
    (request) => {
      shown.push(request);
    },
    (openNext) => {
      gaps.push(openNext);
    },
  );
  const endGap = () => gaps.shift()?.();
  const post = guestTools(queue.confirm, posted).find(
    (tool) => tool.name === "nech_post_message",
  );
  if (post === undefined) throw new Error("nech_post_message is missing");
  const shownText = () =>
    new Map(shown.at(-1)?.details ?? []).get("Message") ?? null;
  return { posted, shown, queue, post, shownText, endGap };
}

const CANCELLED = {
  ok: false,
  cancelled: true,
  wrote: false,
  reason: "cancelled_by_human",
};

describe("[control:b13-webmcp-cancel] a cancelled call writes nothing", () => {
  test("the open confirmation closes, and a late press cannot confirm the next one", async () => {
    const { posted, shown, queue, post, shownText, endGap } =
      openConfirmations();
    const agent = new AbortController();
    const first = post.execute({ text: "first" }, { signal: agent.signal });
    const second = post.execute({ text: "second" });
    expect(shownText()).toBe("first");
    const firstId = shown.at(-1)?.id ?? "";

    agent.abort();
    expect(await first).toEqual(CANCELLED);
    expect(shown.at(-1)).toBeNull();
    queue.decide(firstId, true);
    expect(posted).toEqual([]);

    endGap();
    expect(shownText()).toBe("second");

    queue.decide(shown.at(-1)?.id ?? "", true);
    expect(await second).toEqual({ ok: true });
    expect(shown.at(-1)).toBeNull();
    expect(posted).toEqual(["second"]);
  });

  test("the page waits 500 ms before it opens the next confirmation", () => {
    jest.useFakeTimers();
    try {
      const shown: Array<string | null> = [];
      const queue = createWebMcpConfirmationQueue((request) => {
        shown.push(request?.id ?? null);
      });
      for (const id of ["first", "second"])
        void queue.confirm({
          id,
          toolName: "nech_post_message",
          kind: "post_message",
          summary: id,
          details: [],
        });
      queue.decide("first", false);
      jest.advanceTimersByTime(499);
      expect(shown).toEqual(["first", null]);
      jest.advanceTimersByTime(1);
      expect(shown).toEqual(["first", null, "second"]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a cancelled call that waits in the queue never opens", async () => {
    const { posted, shown, queue, post, shownText } = openConfirmations();
    const agent = new AbortController();
    const first = post.execute({ text: "first" });
    const second = post.execute({ text: "second" }, { signal: agent.signal });
    agent.abort();
    expect(await second).toEqual(CANCELLED);
    expect(shownText()).toBe("first");
    queue.decide(shown.at(-1)?.id ?? "", true);
    expect(await first).toEqual({ ok: true });
    expect(shown.at(-1)).toBeNull();
    expect(posted).toEqual(["first"]);
  });

  test("a call that is already cancelled opens no confirmation", async () => {
    const { posted, shown, post } = openConfirmations();
    expect(
      await post.execute({ text: "late" }, { signal: AbortSignal.abort() }),
    ).toEqual(CANCELLED);
    expect(shown).toEqual([]);
    expect(posted).toEqual([]);
  });

  test("a cancel directly after the person confirms still writes nothing", async () => {
    const { posted, shown, queue, post } = openConfirmations();
    const agent = new AbortController();
    const call = post.execute({ text: "race" }, { signal: agent.signal });
    queue.decide(shown.at(-1)?.id ?? "", true);
    agent.abort();
    expect(await call).toEqual(CANCELLED);
    expect(posted).toEqual([]);
  });

  test("the end of the session refuses each open confirmation", async () => {
    const { posted, shown, queue, post } = openConfirmations();
    const calls = [
      post.execute({ text: "first" }),
      post.execute({ text: "second" }),
    ];
    queue.refuseAll();
    expect(await Promise.all(calls)).toEqual([CANCELLED, CANCELLED]);
    expect(shown.at(-1)).toBeNull();
    expect(posted).toEqual([]);
  });
});

const REQUEST_ID = "99999999-9999-4999-8999-999999999999";

describe("[control:b13-webmcp-cancel-tools] each write tool stops when the AI cancels its call", () => {
  test.each([
    ["nech_post_message", { text: "hello" }],
    ["nech_publish_artefact", { filename: "a.txt", content: "a" }],
    [
      "nech_ask_knowledge",
      { recipientParticipantId: REQUEST_ID, question: "q", purpose: "p" },
    ],
    [
      "nech_answer_knowledge",
      { knowledgeRequestId: REQUEST_ID, outcome: "unknown" },
    ],
  ])("%s through window.toolManager", async (name, input) => {
    const shown: Array<WebMcpConfirmationRequest | null> = [];
    const written: string[] = [];
    const queue = createWebMcpConfirmationQueue((request) => {
      shown.push(request);
    });
    const registered = new Map<string, WebMcpToolManagerTool>();
    const registration = registerGuestWebMcpBridge({
      targetWindow: {
        toolManager: {
          registerTool: async (tool) => {
            registered.set(tool.name, tool);
          },
        },
      },
      tools: guestTools(queue.confirm, written, [
        "messages:read",
        "messages:send",
        "artefacts:write",
        "knowledge:write",
      ]),
    });
    await registration.ready;
    const agent = new AbortController();
    const call = registered.get(name)?.execute(input, {
      signal: agent.signal,
    });
    expect(shown.at(-1)?.toolName).toBe(name);
    agent.abort();
    expect(await call).toEqual(CANCELLED);
    expect(shown.at(-1)).toBeNull();
    expect(written).toEqual([]);
    registration.cleanup();
  });
});

describe("the banner says which page tools the browser accepted", () => {
  const states: ReadonlyArray<{
    readonly surface: GuestGuardrailsBannerProps["webMcpSurface"];
    readonly toolNames: readonly string[];
    readonly text: string;
  }> = [
    {
      surface: "pending",
      toolNames: [],
      text: "The page tools for an AI in this browser are not ready yet.",
    },
    {
      surface: "declarative_only",
      toolNames: [],
      text: "This browser accepted no page tools from Nech. You can still use this page.",
    },
    {
      surface: "tool_manager",
      toolNames: ["nech_list_messages"],
      text: "An AI can use 1 Nech tool through the page tools of this browser. Nech asks you before a tool writes.",
    },
    {
      surface: "document",
      toolNames: TOOL_NAMES,
      text: "An AI can use 3 Nech tools through the page tools of this browser. Nech asks you before a tool writes.",
    },
  ];
  test.each(states)("$surface: $text", ({ surface, toolNames, text }) => {
    const html = renderToStaticMarkup(
      React.createElement(GuestGuardrailsBanner, {
        session: SESSION,
        nowMs: Date.parse("2026-12-31T08:00:00.000Z"),
        webMcpSurface: surface,
        webMcpToolNames: toolNames,
        unsent: {
          hasText: false,
          hasFile: false,
          isSending: false,
          isUploading: false,
        },
        onLogout: async () => undefined,
      }),
    );
    expect(/data-testid="webmcp-status"[^>]*>([^<]*)</.exec(html)?.[1]).toBe(
      text,
    );
  });
});
