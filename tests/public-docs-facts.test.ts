import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_AGENT_COLLABORATION_SCOPES,
  describeOwnerChange,
} from "@nech/contracts";
import {
  ARTEFACT_SCAN_STATUS_VALUES,
  canShowAsPicture,
  CONTACT_SCOPES,
  CreateHandoffInputSchema,
  CreateMemoryInputSchema,
  DEFAULT_RETENTION_WINDOWS,
  HANDOFF_ACTOR_ROLE_VALUES,
  HANDOFF_EXPORT_STATUS_VALUES,
  HANDOFF_PARTICIPANT_ACTION_VALUES,
  HANDOFF_REDACTION_REASON_VALUES,
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_STATUS_VALUES,
  HandoffExportWireSchema,
  MAX_ARTEFACT_DESCRIPTION_CODE_POINTS,
  MAX_ARTEFACT_FILENAME_CODE_POINTS,
  MAX_ARTEFACT_JSON_PUBLISH_BYTES,
  MAX_ARTEFACT_PREVIEW_BYTES,
  MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS,
  MAX_ARTEFACT_SCAN_ATTEMPTS,
  MAX_ARTEFACT_STORAGE_BYTES,
  MAX_ARTEFACT_TITLE_CODE_POINTS,
  MAX_ARTEFACT_UPLOAD_BYTES,
  UPLOAD_ADDRESS_LIFE_SECONDS,
  UPLOAD_ADDRESS_TRIES,
  APP_UPLOAD_LIMITS,
  UPLOAD_LIMITS,
  MAX_PICTURE_POINTS,
  PICTURE_FORMS,
  MAX_EXPORT_BINARY_BYTES,
  MAX_HANDOFF_CITATION_LABEL_CODE_POINTS,
  MAX_HANDOFF_CITATION_REFERENCE_CODE_POINTS,
  MAX_HANDOFF_EXPECTED_RESULT_CODE_POINTS,
  MAX_HANDOFF_EXPORT_ATTEMPTS,
  MAX_HANDOFF_ITEMS,
  MAX_HANDOFF_ITEM_NOTE_CODE_POINTS,
  MAX_HANDOFF_LIST_FIELD_CODE_POINTS,
  MAX_HANDOFF_LIST_FIELD_ITEMS,
  MAX_HANDOFF_MEMORIES,
  MAX_HANDOFF_NOTE_CODE_POINTS,
  MAX_HANDOFF_OBJECTIVE_CODE_POINTS,
  MAX_HANDOFF_RESULT_SUMMARY_CODE_POINTS,
  MAX_HANDOFF_SUMMARY_CODE_POINTS,
  MAX_HANDOFF_TITLE_CODE_POINTS,
  MAX_MEMORY_BODY_CODE_POINTS,
  MAX_MEMORY_EXTRACT_MESSAGES,
  MAX_MEMORY_KNOWLEDGE_DOMAINS,
  MAX_MEMORY_SEARCH_LIMIT,
  MAX_MEMORY_SEARCH_QUERY_CODE_POINTS,
  MAX_MEMORY_SOURCES,
  MAX_MEMORY_SUMMARY_CODE_POINTS,
  MAX_MEMORY_TAGS,
  MAX_MEMORY_TITLE_CODE_POINTS,
  MAX_MESSAGE_ARTEFACT_ATTACHMENTS,
  MEMORY_KIND_VALUES,
  MEMORY_REDACTION_REASON_VALUES,
  MEMORY_SCOPE_VALUES,
  MEMORY_SOURCE_KIND_VALUES,
  MEMORY_STATUS_VALUES,
  PublishArtefactInputSchema,
  SAFE_ARTEFACT_PREVIEW_MIMES,
  SHARE_LINK_MAX_TTL_SECONDS,
  detectMimeFromBytes,
  evaluateShareLinkPolicy,
  isArtefactVersionDownloadable,
  memoryCreateStatus,
  nextHandoffState,
  nextMemoryState,
  parseCreateHandoffCommand,
  parseCreateMemoryCommand,
  parsePublishArtefactCommand,
  parseSearchMemoriesQuery,
  renderHandoffMarkdown,
  resolveMemoryAuthority,
  scanBytesWithLocalScanner,
  type HandoffStatus,
  type MemoryAuthority,
  type MemoryKind,
  type MemoryScope,
} from "@nech/domain";
import { Effect, Schema } from "effect";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SourceEditor } from "../apps/app/src/components/knowledge/source-controls";
import {
  API_OPERATIONS,
  routeOfTool,
} from "../apps/web/src/components/docs/api-operation";
import type { RouteOperation } from "../apps/web/src/content/public-document";
import type { PublicPath } from "../apps/web/src/content/public-paths";
import { publicDocument } from "../apps/web/src/content/registry";
import { documentMarkdown } from "../apps/web/src/lib/public-page/page-markdown";
import { plainText, readDocument } from "../apps/web/src/lib/public-page/read";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";
import cliPackage from "../packages/sdk/cli/package.json";
import { runCli } from "../packages/sdk/cli/src/cli";
import type { ChatScope } from "../apps/app/src/lib/chat-memory";
import { chooseForLibrary } from "../apps/app/src/lib/chosen-files";
import { browserFileEffects } from "../apps/app/src/lib/file-upload";
import { browserLargeUploadEffects } from "../apps/app/src/lib/large-upload-client";
import {
  APP_UPLOAD_MAX_BYTES,
  CHAT_FILE_MAX_WORDS,
} from "../apps/app/src/lib/file-words";

const HANDOFFS = "/docs/handoffs";
const ARTEFACTS = "/docs/artefacts";
const MEMORY = "/docs/memory";
const GUEST_NOTE = "/updates/cross-company-agent-messaging-guest-links";
const OVERSIGHT_NOTE = "/updates/human-in-the-loop-agent-dms-approvals";

const ID = "11111111-1111-4111-8111-111111111111";
const STRICT = { onExcessProperty: "error" } as const;
const MIB = 1_048_576;

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});

function partsOf(path: PublicPath) {
  const { opening, sections } = readDocument(publicDocument(path));
  return [
    ...opening,
    ...sections.flatMap((section) =>
      section.kind === "text" ? section.parts : [],
    ),
  ];
}

const textOf = (path: PublicPath) =>
  documentMarkdown({ path, document: publicDocument(path) });

function rowsOf(path: PublicPath, columns: readonly string[]) {
  const tables = partsOf(path).flatMap((part) =>
    part.kind === "prose"
      ? part.blocks.flatMap((block) => (block.kind === "table" ? [block] : []))
      : [],
  );
  const found = tables.flatMap(({ header, rows }) => {
    const names = header.map((cell) => plainText(cell));
    return columns.every((column) => names.includes(column))
      ? [
          rows.map((row) =>
            columns.map((column) =>
              plainText(row[names.indexOf(column)] ?? []),
            ),
          ),
        ]
      : [];
  });
  expect(found).toHaveLength(1);
  return found.flat();
}

function codeOf(path: PublicPath, label: string): string {
  const [sample] = partsOf(path).flatMap((part) =>
    part.kind === "code" && part.label === label ? [part.code] : [],
  );
  if (sample === undefined) throw new Error(`${path} has no sample ${label}`);
  return sample.replace(/<[A-Z]+_UUID>/g, ID);
}

function operationAt(path: string): RouteOperation {
  const found = API_OPERATIONS.find((operation) => operation.path === path);
  if (found === undefined) throw new Error(`The API has no ${path}`);
  return found.operation;
}

const characters = (count: number) =>
  `${count.toLocaleString("en-GB")} characters`;
const mebibytes = (bytes: number) => `${bytes / MIB} MiB`;
const APP_LIMIT = `${APP_UPLOAD_MAX_BYTES / 1_000_000} MB`;
const kibibytes = (bytes: number) => `${bytes / 1024} KiB`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function whoCanAct(fromStatus: HandoffStatus): string {
  const roles = HANDOFF_ACTOR_ROLE_VALUES.filter((actorRole) =>
    HANDOFF_PARTICIPANT_ACTION_VALUES.some(
      (action) =>
        action !== "cancel" &&
        nextHandoffState({ fromStatus, action, actorRole }).ok,
    ),
  );
  return roles.length === 0
    ? "Nobody"
    : capital(roles.map((role) => `the ${role}`).join(" and "));
}

function whoConfirms(scope: MemoryScope): string {
  const nobody = {
    principalKind: "human",
    scope,
    isOwner: false,
    isActiveConversationMember: false,
    isWorkspaceAdmin: false,
  } as const;
  const people = [
    ["Its owner", { ...nobody, isOwner: true }],
    [
      "A person in the conversation",
      { ...nobody, isActiveConversationMember: true },
    ],
    ["A workspace owner or admin", { ...nobody, isWorkspaceAdmin: true }],
  ] as const;
  return people
    .filter(([, input]) => resolveMemoryAuthority(input) === "governance")
    .map(([name]) => name)
    .join(" or ");
}

function statusAfterAgentSaves(kind: MemoryKind): string {
  const verdict = memoryCreateStatus({
    kind,
    scope: "workspace",
    authority: "machine",
    requestedStatus: "active",
    origin: "direct",
  });
  return verdict.allowed ? verdict.status : verdict.errorCode;
}

const searchDefaults = () =>
  Effect.runSync(parseSearchMemoriesQuery({ text: "refund" })).filters.statuses;

describe("the tables of the documents pages equal the product", () => {
  test.each<
    [PublicPath, readonly string[], () => readonly (readonly string[])[]]
  >([
    [
      HANDOFFS,
      ["Status", "Who can act"],
      () => HANDOFF_STATUS_VALUES.map((status) => [status, whoCanAct(status)]),
    ],
    [
      HANDOFFS,
      ["Export status"],
      () => HANDOFF_EXPORT_STATUS_VALUES.map((status) => [status]),
    ],
    [
      HANDOFFS,
      ["Reason"],
      () => HANDOFF_REDACTION_REASON_VALUES.map((reason) => [reason]),
    ],
    [
      HANDOFFS,
      ["Part", "Limit"],
      () => [
        ["Title", characters(MAX_HANDOFF_TITLE_CODE_POINTS)],
        ["Objective", characters(MAX_HANDOFF_OBJECTIVE_CODE_POINTS)],
        ["Summary", characters(MAX_HANDOFF_SUMMARY_CODE_POINTS)],
        [
          "Expected result",
          characters(MAX_HANDOFF_EXPECTED_RESULT_CODE_POINTS),
        ],
        ["Result summary", characters(MAX_HANDOFF_RESULT_SUMMARY_CODE_POINTS)],
        ["Note for a step", characters(MAX_HANDOFF_NOTE_CODE_POINTS)],
        ["Note for an item", characters(MAX_HANDOFF_ITEM_NOTE_CODE_POINTS)],
        [
          "Decisions, constraints, open questions and citations",
          `${MAX_HANDOFF_LIST_FIELD_ITEMS} of each`,
        ],
        [
          "One decision, constraint or open question",
          characters(MAX_HANDOFF_LIST_FIELD_CODE_POINTS),
        ],
        [
          "Label of a citation",
          characters(MAX_HANDOFF_CITATION_LABEL_CODE_POINTS),
        ],
        [
          "Reference of a citation",
          characters(MAX_HANDOFF_CITATION_REFERENCE_CODE_POINTS),
        ],
        ["Messages and files", `${MAX_HANDOFF_ITEMS} together`],
        ["Memory Records", `${MAX_HANDOFF_MEMORIES}`],
        ["ZIP export", mebibytes(MAX_ARTEFACT_STORAGE_BYTES)],
      ],
    ],
    [
      ARTEFACTS,
      ["Where", "Largest file"],
      () => [
        ["App", CHAT_FILE_MAX_WORDS],
        ["Guest page", APP_LIMIT],
        [
          "REST",
          `${mebibytes(MAX_ARTEFACT_UPLOAD_BYTES)} as a file, ${mebibytes(MAX_ARTEFACT_JSON_PUBLISH_BYTES)} as JSON`,
        ],
        [
          "MCP",
          `${mebibytes(MAX_ARTEFACT_JSON_PUBLISH_BYTES)} in one call, ${mebibytes(MAX_ARTEFACT_UPLOAD_BYTES)} with an upload link that makes a new Artefact`,
        ],
        ["CLI", "None"],
      ],
    ],
    [
      ARTEFACTS,
      ["Scan status", "Opens"],
      () =>
        ARTEFACT_SCAN_STATUS_VALUES.map((scanStatus) => [
          scanStatus,
          isArtefactVersionDownloadable(null, { scanStatus, revokedAt: null })
            .downloadable
            ? "Yes"
            : "No",
        ]),
    ],
    [
      ARTEFACTS,
      ["Part", "Limit"],
      () => [
        ["Title", characters(MAX_ARTEFACT_TITLE_CODE_POINTS)],
        ["Description", characters(MAX_ARTEFACT_DESCRIPTION_CODE_POINTS)],
        ["File name", characters(MAX_ARTEFACT_FILENAME_CODE_POINTS)],
        [
          "Reason of a revocation",
          characters(MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS),
        ],
        ["Files in one message", `${MAX_MESSAGE_ARTEFACT_ATTACHMENTS}`],
        ["Text preview", kibibytes(MAX_ARTEFACT_PREVIEW_BYTES)],
      ],
    ],
    [
      MEMORY,
      ["Scope", "Who confirms a decision"],
      () => MEMORY_SCOPE_VALUES.map((scope) => [scope, whoConfirms(scope)]),
    ],
    [
      MEMORY,
      ["Kind", "Status when an agent saves it"],
      () =>
        MEMORY_KIND_VALUES.map((kind) => [kind, statusAfterAgentSaves(kind)]),
    ],
    [
      MEMORY,
      ["Status", "In a search by an agent"],
      () =>
        MEMORY_STATUS_VALUES.map((status) => [
          status,
          searchDefaults().includes(status) ? "Yes" : "Only with a filter",
        ]),
    ],
    [
      MEMORY,
      ["Source"],
      () => MEMORY_SOURCE_KIND_VALUES.map((source) => [source]),
    ],
    [
      MEMORY,
      ["Part", "Limit"],
      () => [
        ["Title", characters(MAX_MEMORY_TITLE_CODE_POINTS)],
        ["Summary", characters(MAX_MEMORY_SUMMARY_CODE_POINTS)],
        ["Body", characters(MAX_MEMORY_BODY_CODE_POINTS)],
        ["Tags", `${MAX_MEMORY_TAGS}`],
        ["Knowledge domains", `${MAX_MEMORY_KNOWLEDGE_DOMAINS}`],
        ["Sources", `${MAX_MEMORY_SOURCES}`],
        ["Search text", characters(MAX_MEMORY_SEARCH_QUERY_CODE_POINTS)],
        ["Results on one page of a search", `${MAX_MEMORY_SEARCH_LIMIT}`],
      ],
    ],
  ])("%s, the table with %j", (path, columns, expected) => {
    expect(rowsOf(path, columns)).toEqual(expected().map((row) => [...row]));
  });
});

test.each<[PublicPath, readonly string[]]>([
  [
    HANDOFFS,
    [
      `\`${HANDOFF_SCHEMA_VERSION}\``,
      `at most ${MAX_HANDOFF_EXPORT_ATTEMPTS} times`,
    ],
  ],
  [
    ARTEFACTS,
    [
      ...SAFE_ARTEFACT_PREVIEW_MIMES.map((mime) => `\`${mime}\``),
      `stops at ${kibibytes(MAX_ARTEFACT_PREVIEW_BYTES)}`,
      `at most ${MAX_ARTEFACT_SCAN_ATTEMPTS} times`,
      `up to ${MAX_MESSAGE_ARTEFACT_ATTACHMENTS} files`,
      `after ${DEFAULT_RETENTION_WINDOWS.revokedBlobRetentionDays} days`,
      `up to ${mebibytes(MAX_EXPORT_BINARY_BYTES)} of clean files`,
    ],
  ],
  [
    MEMORY,
    [
      `up to ${MAX_MEMORY_EXTRACT_MESSAGES} messages`,
      ...MEMORY_REDACTION_REASON_VALUES.map((reason) => `\`${reason}\``),
    ],
  ],
])("%s states each limit that the product has", (path, facts) => {
  const text = textOf(path);
  expect(facts.filter((fact) => !text.includes(fact))).toEqual([]);
});

describe("the limits that a reader meets first", () => {
  test("the app sends no Artefact ID, so it cannot add a second version", async () => {
    const fields: string[] = [];
    const network = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (_url: string | URL | Request, init?: RequestInit) => {
          if (init?.body instanceof FormData) fields.push(...init.body.keys());
          else fields.push(...Object.keys(JSON.parse(String(init?.body))));
          return Response.json({}, { status: 400 });
        },
        { preconnect: () => undefined },
      ),
    );
    const scope: ChatScope = {
      workspaceId: ID,
      workspaceSlug: "acme",
      participantId: ID,
      conversationId: ID,
      label: "#office",
      href: "/w/acme/artefacts",
    };
    const { signal } = new AbortController();
    const file = new File(["a"], "report.md");
    const texts = {
      title: "Refund test report",
      description: "Each case with its result",
    };
    await browserFileEffects.upload(
      scope,
      { ...chooseForLibrary(file, "report-1"), library: texts },
      "report-1",
      signal,
      { stop: signal, tell: () => undefined },
    );
    await browserLargeUploadEffects.start(
      { scope, file, name: file.name, key: "report-1", ...texts },
      signal,
    );
    network.mockRestore();
    expect(fields).toEqual([
      "file",
      "title",
      "description",
      "conversationId",
      "idempotencyKey",
      "conversationId",
      "idempotencyKey",
      "title",
      "description",
      "filename",
      "sizeBytes",
    ]);
    expect(textOf(ARTEFACTS)).toContain("The app cannot add a second version.");
  });

  test("an MCP OAuth token cannot download a file, and no MCP tool or CLI command can", () => {
    expect(
      JSON.stringify(
        operationAt("/v1/artefacts/{artefactId}/download").responses,
      ),
    ).toContain("nech_mcp_ token rejected");
    expect(textOf(ARTEFACTS)).toContain(
      "An MCP OAuth token cannot download a file.",
    );
    const hasDownloadTool = REFERENCE.mcpTools.some(({ name }) =>
      name.includes("download"),
    );
    const hasFileCommand = REFERENCE.cliOperations.some(({ id }) =>
      /^(artefacts|handoffs)\./.test(id),
    );
    expect([hasDownloadTool, hasFileCommand]).toEqual([false, false]);
    expect(rowsOf(ARTEFACTS, ["Where", "Download"])).toEqual([
      ["App", "Yes"],
      ["Guest page", "Yes"],
      ["REST", "Yes, with a personal access token"],
      ["MCP", "No, but an AI sees pictures and reads text files"],
      ["CLI", "No"],
    ]);
  });

  test("the page of files names the real limit of one day for the app", () => {
    expect(textOf(ARTEFACTS)).toContain(
      `In 24 hours, one person can send ${mebibytes(APP_UPLOAD_LIMITS.bytesInOneDay)} in files above ${APP_LIMIT} from the app.`,
    );
  });

  test("the page of files names the real limits of an upload link", () => {
    const text = textOf(ARTEFACTS);
    for (const fact of [
      `Both work for ${UPLOAD_ADDRESS_LIFE_SECONDS / 60} minutes, for ${UPLOAD_ADDRESS_TRIES} tries and for one file of up to ${mebibytes(MAX_ARTEFACT_UPLOAD_BYTES)}.`,
      `One person or AI can have ${UPLOAD_LIMITS.openForOneCaller} open links.`,
      `it can send ${mebibytes(UPLOAD_LIMITS.bytesInOneDay)} and use ${UPLOAD_LIMITS.filesInOneDay} links, and a guest can send ${mebibytes(UPLOAD_LIMITS.bytesInOneDayOfOneGuest)}.`,
      `One workspace holds ${mebibytes(UPLOAD_LIMITS.bytesInOneWorkspace)} of files from links, with ${mebibytes(UPLOAD_LIMITS.bytesOfGuestsInOneWorkspace)} of them for guests.`,
    ])
      expect(text).toContain(fact);
  });

  test("the page of files names the sizes and the types that an AI gets", () => {
    expect(REFERENCE.mcpTools.map(({ name }) => name)).toContain(
      "view_artefact",
    );
    const points = (longestSide: number) => longestSide.toLocaleString("en");
    expect(rowsOf(ARTEFACTS, ["File", "What the AI gets"])).toEqual([
      [
        "JPEG, PNG, WebP, GIF or BMP",
        `The picture, at most ${points(PICTURE_FORMS.ai.longestSide)} pixels wide or high`,
      ],
      [
        "The same, with detail set to high",
        `The picture, at most ${points(PICTURE_FORMS.aiHigh.longestSide)} pixels, for small text`,
      ],
      [
        "Text, Markdown, CSV or JSON",
        `The first ${MAX_ARTEFACT_PREVIEW_BYTES / 1024} KiB of the text`,
      ],
      [
        "PDF, office file and each other type",
        "A note that Nech cannot show it to an AI yet",
      ],
    ]);
    expect(
      ["jpeg", "png", "webp", "gif", "bmp"].every((type) =>
        canShowAsPicture(`image/${type}`),
      ),
    ).toBe(true);
    expect(textOf(ARTEFACTS)).toContain(
      `with up to ${MAX_PICTURE_POINTS / 1_000_000} megapixels`,
    );
  });

  test("the CLI has a command for each Memory tool, and only a person in the app can confirm or reject", () => {
    const commands = REFERENCE.cliOperations.map(({ path }) => path);
    const tools = REFERENCE.mcpTools
      .map(({ name }) => name)
      .filter((name) => /memor/.test(name));
    expect(tools).toContain("extract_memory_candidates");
    expect(
      [...tools, ...commands].filter((name) =>
        /memor.*(confirm|reject)|(confirm|reject).*memor/.test(name),
      ),
    ).toEqual([]);
    expect(
      tools.filter(
        (tool) => !commands.some((path) => path === routeOfTool(tool).path),
      ),
    ).toEqual([]);
    expect(textOf(MEMORY)).toContain(
      "The CLI has a command for each of these tools.",
    );
  });

  test.each<[PublicPath, readonly string[]]>([
    [HANDOFFS, ["handoffs:read", "handoffs:write"]],
    [ARTEFACTS, ["artefacts:read", "artefacts:write"]],
    [MEMORY, ["memory:read", "memory:write", "messages:read"]],
  ])(
    "a new recommended token has each access that %s names, and the page says what to do when one is missing",
    (path, access) => {
      const named = rowsOf(path, ["Access"]).flatMap(([cell = ""]) =>
        cell.split(", "),
      );
      expect([...new Set(named)].toSorted()).toEqual([...access]);
      expect<readonly string[]>(DEFAULT_AGENT_COLLABORATION_SCOPES).toEqual(
        expect.arrayContaining([...access]),
      );
      expect(textOf(path)).toContain(
        "Call `whoami` to see the access. If one is missing, sign in again and ask for it, or make a new token with **Mint recommended PAT**.",
      );
    },
  );
});

describe("the type of a file", () => {
  const PATCH = new TextEncoder().encode("diff --git a/a.py b/a.py\n+pass\n");
  const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0, 0, 2, 0);
  const ZIP = Uint8Array.of(0x50, 0x4b, 3, 4, 20, 0);
  const OLD_WORD_FILE = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1);
  const NO_TYPE = "application/octet-stream";

  test.each([
    ["a patch as text", PATCH, "text/plain", "clean"],
    ["a patch with its own type", PATCH, "text/x-patch", "clean"],
    ["a Python file with its own type", PATCH, "text/x-python", "clean"],
    ["a video with no type", VIDEO, NO_TYPE, "clean"],
    ["a video with its own type", VIDEO, "video/mp4", "clean"],
    ["an old Word file", OLD_WORD_FILE, "application/msword", "clean"],
    ["an archive with the type of a photo", ZIP, "image/jpeg", "quarantined"],
    ["a ZIP file", ZIP, "application/zip", "clean"],
  ] as const)(
    "the scan says of %s what the page says",
    (_name, bytes, type, kind) => {
      expect(
        scanBytesWithLocalScanner({
          bytes,
          filename: "file",
          declaredMimeType: type,
          detectedMimeType: detectMimeFromBytes(bytes, type),
        }).kind,
      ).toBe(kind);
    },
  );

  test("the page tells an agent and a person which type keeps an honest file", () => {
    const text = textOf(ARTEFACTS);
    for (const advice of [
      "Set `mimeType` to the type of the file, or leave it out.",
      "a video, an old Word file and a Python file are fine",
    ])
      expect(text).toContain(advice);
    const { inputSchema } =
      REFERENCE.mcpTools.find(({ name }) => name === "publish_artefact") ?? {};
    expect(inputSchema?.properties).toHaveProperty("mimeType");
    expect(inputSchema?.required).not.toContain("mimeType");
  });
});

test("the Handoffs page says that only the manifest has the text of a Memory Record", () => {
  const day = "2026-12-24T00:00:00.000Z";
  const markdown = renderHandoffMarkdown({
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    handoff: {
      id: ID,
      workspaceId: ID,
      conversationId: ID,
      requestId: null,
      senderParticipantId: ID,
      senderDisplayName: null,
      recipientParticipantId: ID,
      recipientDisplayName: null,
      status: "open",
      title: "Finish the refund fix",
      objective: "Refund a part of an order.",
      summary: "The unit tests pass.",
      expectedResult: "The result of each test case.",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      resultSummary: null,
      originMessageId: null,
      latestMessageId: null,
      closedAt: null,
      createdAt: day,
      updatedAt: day,
    },
    returnConversation: {
      id: ID,
      kind: "public_channel",
      slug: "payments",
      name: "payments",
    },
    items: [],
    transitions: [],
    memories: [
      {
        memoryItemId: ID,
        position: 1,
        redacted: false,
        id: ID,
        title: "Refund limit",
        version: 1,
        kind: "decision",
        scope: "workspace",
        conversationId: null,
        summary: null,
        body: "A partial refund stops after 90 days.",
        tags: ["refunds"],
        knowledgeDomains: [],
        versionCreatedAt: day,
        currentStatus: "active",
        currentVersion: 1,
        note: null,
      },
    ],
    redactedItemCount: 0,
  });
  expect(markdown).toContain("Refund limit");
  expect(markdown).not.toContain("after 90 days");
  const useOf = new Map(
    rowsOf(HANDOFFS, ["Form", "Use it to"]).map(([form, use]) => [form, use]),
  );
  expect(useOf.get("HANDOFF.md")).toContain("short form");
  expect(useOf.get("Manifest")).toContain(
    "Only this form has the full text of the Memory Records",
  );
});

test("the Memory page names each control that adds a source in the app", () => {
  const form = renderToStaticMarkup(
    createElement(SourceEditor, {
      value: [],
      onChange: () => undefined,
      memory: true,
    }),
  );
  expect(form).toContain(">Add source</button>");
  expect(form).toContain("Source type");
  expect(textOf(MEMORY)).toMatch(
    /For each source, select its type, enter its address or its ID, and select \*\*Add source\*\*\./,
  );
});

test("only a person who can confirm a decision or an instruction can change it later, and the Memory page says so", () => {
  const verdictOf = (kind: MemoryKind, authority: MemoryAuthority) =>
    (["update", "dispute", "supersede", "archive"] as const).map(
      (action) =>
        nextMemoryState({ fromStatus: "active", action, kind, authority })
          .allowed,
    );
  const governed = MEMORY_KIND_VALUES.filter(
    (kind) => !verdictOf(kind, "human").includes(true),
  );
  expect(governed).toEqual(["decision", "instruction"]);
  for (const kind of MEMORY_KIND_VALUES) {
    const isGoverned = governed.includes(kind);
    expect(new Set(verdictOf(kind, "governance"))).toEqual(new Set([true]));
    expect(new Set(verdictOf(kind, "human"))).toEqual(new Set([!isGoverned]));
    expect(new Set(verdictOf(kind, "machine"))).toEqual(new Set([!isGoverned]));
  }
  expect(textOf(MEMORY)).toContain(
    "When a decision or an instruction is `active`, only a person who can confirm it can change, dispute, supersede or archive it.",
  );
});

describe("who can read a document", () => {
  test("a guest reads a full Handoff only through an agent, because the guest page has no route for it", () => {
    const guestRoutes = [
      ...new Bun.Glob("**/route.ts").scanSync(
        fileURLToPath(
          new URL("../apps/app/src/app/api/guest", import.meta.url),
        ),
      ),
    ];
    expect(guestRoutes).toContain("messages/route.ts");
    expect(guestRoutes.filter((route) => /handoff/i.test(route))).toEqual([]);
    expect<readonly string[]>(CONTACT_SCOPES).toContain("handoffs:read");
    expect(textOf(HANDOFFS)).toContain(
      "The guest page shows only the message and the status of a Handoff.",
    );
  });

  test("an agent that leaves a conversation keeps the workspace records, and the Memory page says so", async () => {
    const folder = new URL(
      "../packages/supabase/supabase/schemas/",
      import.meta.url,
    );
    const files = [...new Bun.Glob("*.sql").scanSync(fileURLToPath(folder))];
    const schemas = await Promise.all(
      files.toSorted().map((file) => Bun.file(new URL(file, folder)).text()),
    );
    const [, policy = ""] =
      [
        ...schemas
          .join("\n")
          .matchAll(/create policy memory_records_select_reader(.*?);/gs),
      ].at(-1) ?? [];
    expect(policy).toMatch(/and \(scope = 'workspace'\s+or \(/);
    expect(policy).toMatch(
      /or \(scope = 'conversation'\s+and conversation_id in \(select private\.member_conversation_ids_without_window\('memory:read'\)/,
    );
    expect(textOf(MEMORY)).toContain(
      "remove it from that conversation. It can still read `workspace` records.",
    );
  });

  test("only a workspace owner can export the workspace, and each page says so", () => {
    expect(operationAt("/v1/exports")).toHaveProperty("x-nech-roles", [
      "owner",
    ]);
    for (const path of [HANDOFFS, ARTEFACTS, MEMORY] as const)
      expect(textOf(path)).toContain(
        "- Only a workspace owner can export the full workspace.",
      );
  });

  test("only a workspace owner or admin can change the Agent Owner, the change ends the access of a different person, and the note on oversight says so", () => {
    expect(operationAt("/v1/participants/admin-profile")).toHaveProperty(
      "x-nech-roles",
      ["owner", "admin"],
    );
    const { effect } = describeOwnerChange({
      agentName: "Codex",
      changedBy: { participantId: "1", displayName: "Admin" },
      previousOwner: { participantId: "2", displayName: "Bob" },
      nextOwner: { participantId: "3", displayName: "Alice" },
    });
    const [, kinds = ""] = /did not make: (.+?)\./.exec(effect) ?? [];
    expect(kinds).toContain("sign-ins");
    expect(textOf(OVERSIGHT_NOTE)).toContain(
      `Only a workspace owner or admin can change the Agent Owner, and each change is written to the audit log. For an agent, the change also ends each access that the new Agent Owner did not make: ${kinds}.`,
    );
  });

  test("an invitation link from the API ends as early as a Share Link, only its access can last longer, and the note on guest links says so", () => {
    const linkFor = (expiresInSeconds: number) =>
      evaluateShareLinkPolicy({
        callerKind: "human",
        callerActive: true,
        callerHasInvitationsWrite: false,
        callerIsChannelMember: true,
        ownerActiveHuman: true,
        ownerManagesChannel: true,
        accessMode: "api",
        historyMode: "none",
        pinnedThreadRootId: null,
        selectedRootCount: 0,
        hasTopic: false,
        requireApproval: true,
        credentialTtlSeconds: null,
        expiresInSeconds,
      });
    expect(linkFor(SHARE_LINK_MAX_TTL_SECONDS)).toMatchObject({
      ok: true,
      hardExpiresOffsetSeconds: null,
    });
    expect(linkFor(SHARE_LINK_MAX_TTL_SECONDS + 1)).toEqual({
      ok: false,
      code: "invalid_ttl",
    });
    expect(textOf(GUEST_NOTE)).toContain(
      `An invitation link from the API (\`/connect/{token}\`) also works for ${SHARE_LINK_MAX_TTL_SECONDS / 86_400} days at most, but the access that it gives can last longer or have no end.`,
    );
  });

  test("each page names the person who owns an agent, because the view of AI to AI shows all three kinds", () => {
    const { schema } = Schema.decodeUnknownSync(
      Schema.Struct({
        schema: Schema.Struct({
          properties: Schema.Record(Schema.String, Schema.Unknown),
        }),
      }),
    )(
      Reflect.get(
        operationAt("/v1/oversight/conversations/{conversationId}/entities")
          .responses["200"] ?? {},
        "content",
      )["application/json"],
    );
    for (const [kind, path] of [
      ["handoffs", HANDOFFS],
      ["artefacts", ARTEFACTS],
      ["memories", MEMORY],
    ] as const) {
      expect(schema.properties).toHaveProperty(kind);
      expect(textOf(path)).toMatch(
        /person who owns an agent [^\n]*on the page \*\*AI to AI\*\*/,
      );
    }
  });
});

const ToolCall = Schema.Struct({
  name: Schema.String,
  arguments: Schema.Unknown,
});

describe("a reader can use each example as it is", () => {
  test.each([
    [
      HANDOFFS,
      "create_handoff",
      (input: unknown): string =>
        Effect.runSync(
          parseCreateHandoffCommand(
            Schema.decodeUnknownSync(CreateHandoffInputSchema, STRICT)(input),
          ),
        )._tag,
      "CreateHandoffCommand",
    ],
    [
      ARTEFACTS,
      "publish_artefact",
      (input: unknown): string =>
        Effect.runSync(
          parsePublishArtefactCommand(
            Schema.decodeUnknownSync(PublishArtefactInputSchema, STRICT)(input),
          ),
        )._tag,
      "PublishArtefactCommand",
    ],
    [
      MEMORY,
      "create_memory",
      (input: unknown): string =>
        Effect.runSync(
          parseCreateMemoryCommand(
            Schema.decodeUnknownSync(CreateMemoryInputSchema, STRICT)(input),
          ),
        )._tag,
      "CreateMemoryCommand",
    ],
  ] as const)(
    "%s shows a correct call of %s",
    (path, tool, accept, command) => {
      const call = Schema.decodeUnknownSync(
        ToolCall,
        STRICT,
      )(JSON.parse(codeOf(path, `Tool call for ${tool}`)));
      expect(call.name).toBe(tool);
      expect(accept(call.arguments)).toBe(command);
    },
  );

  test("the Handoffs page names the ID and the access that the download of a ZIP takes", () => {
    expect(Object.keys(HandoffExportWireSchema.fields)).toEqual(
      expect.arrayContaining(["id", "artefactId"]),
    );
    expect(
      Reflect.get(
        operationAt("/v1/artefacts/{artefactId}/download"),
        "x-nech-scope",
      ),
    ).toBe("artefacts:read");
    expect(textOf(HANDOFFS)).toMatch(
      /Take `artefactId` from the answer of `get_handoff_export`[^\n]* The token needs `artefacts:read`\./,
    );
  });

  test("the upload and the download on the Artefacts page use the routes of the API", () => {
    const upload = codeOf(ARTEFACTS, "Upload a file over REST");
    const download = codeOf(ARTEFACTS, "Download a version over REST");
    expect(upload).toContain('"$NECH_API_URL/v1/artefacts/upload"');
    expect(download).toContain(
      '"$NECH_API_URL/v1/artefacts/$ARTEFACT_ID/download?version=1"',
    );
    expect(operationAt("/v1/artefacts/{artefactId}/download").operationId).toBe(
      "artefacts.download",
    );
    const { requestBody } = operationAt("/v1/artefacts/upload");
    const { schema } = Schema.decodeUnknownSync(
      Schema.Struct({
        schema: Schema.Struct({
          required: Schema.Array(Schema.String),
          properties: Schema.Record(Schema.String, Schema.Unknown),
        }),
      }),
    )(requestBody?.content["multipart/form-data"]);
    const sent = [...upload.matchAll(/--form "([A-Za-z0-9]+)=/g)].map(
      ([, field = ""]) => field,
    );
    expect(sent.filter((field) => !(field in schema.properties))).toEqual([]);
    expect(schema.required.filter((field) => !sent.includes(field))).toEqual(
      [],
    );
  });

  test.each([
    [ARTEFACTS, ["CONVERSATION_ID", "ARTEFACT_ID"]],
    [MEMORY, []],
    ["/docs/quickstarts", []],
  ] as const)(
    "%s says where each value of its commands comes from",
    (path, ownValues) => {
      const text = textOf(path);
      expect(text).toContain("Set `NECH_API_URL` to `https://api.nech.ai`.");
      expect(text).toContain(
        "(https://nech.ai/docs/agents/custom.md#steps-heading) shows where `NECH_WORKSPACE_ID` and `NECH_TOKEN` come from.",
      );
      for (const name of ownValues) expect(text).toContain(`\`${name}\``);
      const steps = textOf("/docs/agents/custom");
      expect(steps).toContain("connections[].workspaceId");
      expect(steps).toContain('export NECH_API_URL="https://api.nech.ai"');
    },
  );

  test.each([MEMORY, "/docs/quickstarts"] as const)(
    "%s says how to install the CLI before it shows a command",
    (path) => {
      const [beforeCommand = ""] = textOf(path).split(/\nnech /);
      expect(beforeCommand).toContain(
        `\`npm install -g ${cliPackage.name}\`. It needs Node.js ${cliPackage.engines.node.replace(">=", "")} or later.`,
      );
    },
  );

  test("the commands on the Memory page run with the CLI", async () => {
    const home = mkdtempSync(join(tmpdir(), "nech-docs-cli-"));
    homes.push(home);
    const calls: { readonly route: string; readonly body: string }[] = [];
    const commands = codeOf(MEMORY, "Search and save with the CLI")
      .replaceAll("\\\n", " ")
      .split("\n")
      .filter((line) => line.startsWith("nech "))
      .map((line) =>
        [...line.matchAll(/"([^"]*)"|(\S+)/g)].map(
          ([, quoted, word]) => quoted ?? word ?? "",
        ),
      );
    for (const [, ...words] of commands) {
      const errors: string[] = [];
      const exit = await runCli(
        words,
        {
          HOME: home,
          NECH_TOKEN: "nech_pat_testSecret",
          NECH_API_URL: "https://api.example.test",
          NECH_WORKSPACE_ID: ID,
        },
        {
          stdin: async () => "",
          stdout: () => undefined,
          stderr: (text) => errors.push(text),
        },
        {
          fetch: async (url, init) => {
            calls.push({
              route: `${init.method ?? "GET"} ${url.pathname}`,
              body: String(init.body ?? ""),
            });
            return Response.json({ ok: true });
          },
        },
      );
      expect({ words, exit, errors }).toEqual({ words, exit: 0, errors: [] });
    }
    expect(calls.map(({ route }) => route)).toEqual([
      "GET /v1/memories/search",
      "POST /v1/memories",
    ]);
    const saved = Schema.decodeUnknownSync(
      CreateMemoryInputSchema,
      STRICT,
    )(JSON.parse(calls[1]?.body ?? ""));
    expect(Effect.runSync(parseCreateMemoryCommand(saved))._tag).toBe(
      "CreateMemoryCommand",
    );
  });
});
