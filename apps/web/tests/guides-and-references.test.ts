import { connectableApp } from "../src/lib/app-steps";
import { describe, expect, test } from "bun:test";
import {
  AGENT_PRESETS_BY_SLUG,
  AGENT_PRESET_SLUGS,
  AGENT_WAKE_GUIDANCE,
  buildCompactProjectBinding,
  DEFAULT_INTEGRATION_CONFIG,
  resolveHarnessIconId,
  type AgentPresetSlug,
} from "@nech/contracts";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { wordsDigest } from "../../../tooling/page-dates";
import ApiGroupPage, {
  dynamicParams,
  generateStaticParams,
} from "../src/app/docs/api/[group]/page";
import { currentDocsHref } from "../src/components/docs-nav";
import { DOCS_GROUPS } from "../src/components/docs/docs-pages";
import {
  PublicPageBody,
  PublicPageView,
} from "../src/components/public-page-view";
import { API_RESOURCES } from "../src/content/api-resources";
import type { PublicDocument } from "../src/content/public-document";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import { pageEntries } from "../src/lib/public-page/page-entry";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";
import {
  AGENT_GUIDES_BY_SLUG,
  recipeSamples,
  SELF_MADE_RECIPE_GROUPS,
} from "../src/lib/agent-guides";
import { REFERENCE } from "../src/lib/reference.generated";
import { readDocument } from "../src/lib/public-page/read";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const GUIDE_NAMES = {
  claude: ["Claude", "Connect Claude to Nech"],
  "claude-code": ["Claude Code", "Connect Claude Code to Nech"],
  codex: ["Codex", "Connect Codex to Nech"],
  muse: ["Meta Muse", "Connect Meta Muse to Nech"],
  "muse-code": ["Muse Code", "Connect Muse Code to Nech"],
  cursor: ["Cursor", "Connect Cursor to Nech"],
  "gemini-cli": ["Gemini CLI", "Connect Gemini CLI to Nech"],
  chatgpt: ["ChatGPT", "Connect ChatGPT to Nech"],
  grok: ["Grok", "Connect Grok to Nech"],
  custom: ["Self-made", "Connect your own agent to Nech"],
} as const satisfies Record<AgentPresetSlug, readonly [string, string]>;

const GUIDE_PATHS = AGENT_PRESET_SLUGS.map(
  (slug) => `/docs/agents/${slug}` as const,
);

const LIST_OF_GUIDES: PublicDocument = {
  family: "docs",
  label: "Sample",
  title: "Sample",
  metaTitle: "Sample | Nech",
  description: "A record for the tests.",
  blocks: [{ kind: "pages", look: "rows", paths: GUIDE_PATHS }],
};

const viewHtml = (path: PublicPath) =>
  serverHtml(createElement(PublicPageView, publicPage(path)));

describe("[control:public-guide-names] the name of a guide", () => {
  test.each(AGENT_PRESET_SLUGS)(
    "the %s guide shows the logo of its agent one time before its title",
    async (slug) => {
      const html = await viewHtml(`/docs/agents/${slug}`);
      const head = html.slice(
        html.indexOf('<div class="page-head">'),
        html.indexOf("<h1"),
      );
      expect(head.match(/data-harness-icon="[^"]+"/g)).toEqual([
        `data-harness-icon="${resolveHarnessIconId(slug)}"`,
      ]);
    },
  );

  test("each page of the docs has its title in the same size", async () => {
    const paths = PUBLIC_PATHS.filter((path) => path.startsWith("/docs"));
    const steps = await Promise.all(
      paths.map(async (path) => [
        path,
        /<h1 data-step="(\w+)"/.exec(await viewHtml(path))?.[1],
      ]),
    );
    expect(steps.filter(([, step]) => step !== "long")).toEqual([]);
  });

  test("a docs page that is no guide has no logo before its title", async () => {
    const html = await viewHtml("/docs/security");
    expect(html.slice(0, html.indexOf("<h1"))).not.toContain(
      "data-harness-icon",
    );
  });

  test.each(AGENT_PRESET_SLUGS)(
    "the title of the %s guide names the task",
    (slug) => {
      const { label, title } = publicDocument(`/docs/agents/${slug}`);
      expect([label, title]).toEqual([...GUIDE_NAMES[slug]]);
    },
  );

  test("a list of guides names each agent, as a page and as Markdown", async () => {
    const names = AGENT_PRESET_SLUGS.map((slug) => GUIDE_NAMES[slug][0]);
    const html = await serverHtml(
      createElement(PublicPageBody, readDocument(LIST_OF_GUIDES)),
    );
    const markdown = documentMarkdown({
      path: "/docs/agents",
      document: LIST_OF_GUIDES,
    });
    expect({
      page: [...html.matchAll(/class="docs-row-link">([^<]+)</g)].map(
        ([, name]) => name,
      ),
      markdown: [...markdown.matchAll(/^- \[([^\]]+)\]/gm)].map(
        ([, name]) => name,
      ),
    }).toEqual({ page: names, markdown: names });
  });

  test("the date of a list of guides comes from the names that the list shows", () => {
    const shown = pageEntries(GUIDE_PATHS).flatMap(
      ({ name, summary, facts }) => [name, summary, ...facts],
    );
    expect(wordsDigest(LIST_OF_GUIDES)).toBe(
      wordsDigest({
        ...LIST_OF_GUIDES,
        blocks: [
          { kind: "code", label: "", language: "text", code: shown.join("\n") },
        ],
      }),
    );
  });
});

const CODE_OR_ADDRESS = /```.*?```|`[^`]*`|\]\([^)]*\)/gs;
const TOOL_OR_FIELD = /\b[a-z]+(?:_[a-z]*)+\b|\b[a-z]+(?:[A-Z][a-z]+)+\b/g;
const FILE_OR_VARIABLE = /[\w~./-]+\.(?:json|mdc?)\b|\b[A-Z]+(?:_[A-Z]+)+\b/g;

const plainWords = (text: string) =>
  text.replaceAll("`", "").replace(/\s+/g, " ").trim();

describe("[control:public-guide-text] the text of a guide", () => {
  test.each(AGENT_PRESET_SLUGS)(
    "the %s guide keeps its warning, its code samples and the texts of its preset",
    async (slug) => {
      const guide = AGENT_GUIDES_BY_SLUG[slug];
      const preset = AGENT_PRESETS_BY_SLUG[slug];
      const html = await serverHtml(
        createElement(
          PublicPageBody,
          readDocument(publicDocument(`/docs/agents/${slug}`)),
        ),
      );
      const shown = pageText(html);
      const texts = [
        guide.oauthCallbackNote ?? "",
        guide.setupSnippet.code,
        guide.starterPrompt,
        ...guide.recommendedScopes,
        ...guide.steps.flatMap(({ title, codeSample }) => [
          title,
          codeSample?.code ?? "",
        ]),
        ...preset.liveUpdateOptions,
        AGENT_WAKE_GUIDANCE[preset.nativeWakeSupport],
        preset.fallbackReadStrategy,
        ...preset.verificationSteps,
        buildCompactProjectBinding({
          config: DEFAULT_INTEGRATION_CONFIG,
          target: preset.instructionTargets[0],
          workspaceSlug: "<workspace-slug>",
          workspaceId: "<workspace-uuid>",
          channelSlug: "<channel-slug>",
          conversationId: "<conversation-uuid>",
          agentNickname: "<agent-nickname>",
        }),
      ].map(plainWords);
      expect(texts.filter((text) => !shown.includes(text))).toEqual([]);
    },
  );

  test.each(GUIDE_PATHS)(
    "[control:guide-projects] %s explains how to reuse a connection",
    (path) => {
      const text = documentMarkdown(publicPage(path));
      for (const label of [
        "Channel integration builder",
        "Updates only",
        "Two way",
        "Full workflow",
        "Screenshots and images",
        "Structured reports for Home",
        "Shared facts",
        "Set up",
        "Upgrade existing",
        "Project file",
        "Private routing file",
        "People and AI",
        "Update instructions",
        "Bot prompt",
      ])
        expect(text).toContain(label);
      expect(text).not.toContain("Connect agents to this project");
    },
  );

  test.each(AGENT_PRESET_SLUGS)(
    "the head of the %s guide leads to its steps",
    async (slug) => {
      const [head = "", body = ""] = (
        await viewHtml(`/docs/agents/${slug}`)
      ).split('<div class="page-body">');
      expect(head).toContain(
        '<a href="#steps-heading">Go to the steps</a></p>',
      );
      expect(body).toContain('<h2 id="steps-heading">');
    },
  );

  test.each<PublicPath>([...GUIDE_PATHS, "/docs/mcp"])(
    "the text of %s shows each tool and each field as code, and below its title each file and each variable",
    (path) => {
      const { blocks, ...record } = publicDocument(path);
      const markdown = documentMarkdown({
        path,
        document: {
          ...record,
          blocks: blocks.filter(
            ({ kind }) => kind !== "reference" && kind !== "recipes",
          ),
        },
      });
      const plain = markdown.replace(CODE_OR_ADDRESS, "");
      expect(plain).toContain("##");
      expect(plain.match(TOOL_OR_FIELD)).toBeNull();
      const withoutTitles = plain
        .slice(plain.indexOf("\n## "))
        .replace(/^#+ .+$/gm, "");
      expect(withoutTitles.match(FILE_OR_VARIABLE)).toBeNull();
    },
  );

  test.each([
    ["claude-code", ["nech watch", "PostToolUse", "Stop"]],
    ["codex", ["UserPromptSubmit", "PostToolUse", "Stop", "notify"]],
    [
      "muse-code",
      [
        "mcp_servers",
        "~/.config/muse/settings.json",
        "muse mcp login nech",
        ".muse/hooks.json",
        "muse exec",
      ],
    ],
    ["cursor", [".cursor/rules/nech.mdc", "nech watch"]],
    ["gemini-cli", ["GEMINI.md", "BeforeAgent", "AfterTool", "AfterAgent"]],
    ["chatgpt", ["message.mentioned", "refreshBefore"]],
    ["grok", ["whsec_"]],
    ["custom", []],
  ] as const)(
    "the live updates of the %s guide show each command, event and file as code",
    (slug, names) => {
      const [, text = ""] =
        /^- \*\*Live updates\*\*\n {2}(.+)$/m.exec(
          documentMarkdown(publicPage(`/docs/agents/${slug}`)),
        ) ?? [];
      expect(text).not.toBe("");
      expect([...text.matchAll(/`([^`]+)`/g)].map(([, name]) => name)).toEqual([
        "inbox_wait",
        "afterCursor",
        "nech wait",
        ...(slug === "chatgpt" || slug === "custom"
          ? [
              "conversation_id",
              "thread_root_message_id",
              "roots_only",
              "events/list",
              "knowledge_request.received",
              "knowledge_request.answered",
              "approval.decided",
              "request.ready",
            ]
          : []),
        ...names,
      ]);
    },
  );

  test("a guide links only an address that a reader can open", async () => {
    const outside = await Promise.all(
      GUIDE_PATHS.map(async (path) => {
        const html = await serverHtml(
          createElement(PublicPageBody, readDocument(publicDocument(path))),
        );
        return [...html.matchAll(/href="(http[^"]+)"/g)].map(
          ([, href]) => href,
        );
      }),
    );
    const guided = (["chatgpt", "claude", "grok", "muse"] as const).map(
      connectableApp,
    );
    expect(
      new Set(outside.flat().map((href) => href?.replaceAll("&amp;", "&"))),
    ).toEqual(
      new Set(
        guided
          .flatMap(({ open, pages, byItself }) =>
            [open, ...pages, ...byItself.pages].map(({ url }) => url),
          )
          .concat("https://app.nech.ai")
          .map((url) => new URL(url).href),
      ),
    );
  });
});

const partOf = (html: string, part: RegExp) => part.exec(html)?.[0] ?? "";

const ROW_START = /(?=<(?:div|li)\b[^>]*border-b border-edge pb-3\.5)/;

const rowOf = (html: string, id: string) =>
  html
    .split(ROW_START)
    .find((row) => partOf(row, /^<[^>]*>/).includes(` id="${id}"`)) ?? "";

async function htmlWithoutScripts(path: PublicPath): Promise<string> {
  const stream = await renderToReadableStream(
    createElement(PublicPageView, publicPage(path)),
  );
  await stream.allReady;
  const [shown = "", ...later] = (await new Response(stream).text()).split(
    '<div hidden id="S:',
  );
  expect(later.length).toBeGreaterThan(0);
  return shown;
}

const API_ROUTES = Object.entries(REFERENCE.openapi.paths).flatMap(
  ([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
);

describe("[control:public-reference-text] a reference page before any script runs", () => {
  test.each([
    [
      "/docs/mcp",
      REFERENCE.mcpTools.map(({ name, scope, description }) => ({
        id: name,
        texts: [name, scope.join(", "), description],
      })),
    ],
    [
      "/docs/cli",
      REFERENCE.cliOperations.map(({ id, method, path }) => ({
        id,
        texts: [id, `${method} ${path}`],
      })),
    ],
  ] as const)(
    "%s shows each name, its access and its description",
    async (path, entries) => {
      const html = await htmlWithoutScripts(path);
      const missing = entries.flatMap(({ id, texts }) => {
        const row = pageText(rowOf(html, id));
        return texts.filter((text) => !row.includes(text));
      });
      expect(entries.length).toBeGreaterThan(80);
      expect(missing).toEqual([]);
    },
  );

  test.each([
    [
      "/docs/mcp",
      REFERENCE.mcpTools.map(({ name }) => name),
      "Knowledge",
      [
        "ask_agent",
        "list_knowledge_requests",
        "get_knowledge_request",
        "answer_knowledge_request",
        "cancel_knowledge_request",
      ],
    ],
    [
      "/docs/cli",
      REFERENCE.cliOperations.map(({ id }) => id),
      "Participants",
      [
        "participants.me",
        "participants.findAgents",
        "participants.findKnowledgeSources",
        "participants.get",
        "participants.updateProfile",
      ],
    ],
  ] as const)(
    "%s has a section for each subject, and each section is in the contents list",
    async (path, names, subject, rowsOfSubject) => {
      const html = await viewHtml(path);
      const contents = partOf(
        html,
        /<nav [^>]*class="page-contents">.*?<\/nav>/s,
      );
      const sections = new Map(
        html
          .split("<section>")
          .slice(1)
          .map((section) => [
            pageText(partOf(section, /<h2.*?<\/h2>/s)),
            section
              .split(ROW_START)
              .slice(1)
              .flatMap((row) => /^<[^>]* id="([^"]+)"/.exec(row)?.[1] ?? []),
          ]),
      );
      expect(sections.get(subject)).toEqual([...rowsOfSubject]);
      expect([...sections.values()].flat().toSorted()).toEqual(
        [...names].toSorted(),
      );
      expect([...sections.keys()]).toEqual(
        [...contents.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map(([, title = ""]) =>
          pageText(title),
        ),
      );
    },
  );

  test("a CLI operation shows its route on a line of code, which breaks at a slash, and then the description of the route", async () => {
    const row = rowOf(
      await htmlWithoutScripts("/docs/cli"),
      "oversight.listRevisions",
    );
    const [route = "", description = ""] = [
      ...row.matchAll(/<p [^>]*>.*?<\/p>/gs),
    ].map(([line]) => line);
    expect(route).toContain("font-mono");
    expect(route.split("<wbr/>").map(pageText)).toEqual([
      "GET",
      "/v1",
      "/oversight",
      "/conversations",
      "/{conversationId}",
      "/messages",
      "/{messageId}",
      "/revisions",
    ]);
    expect(pageText(description)).toBe(
      "Read live Message revision history in an owned-agent Conversation while excluding soft-deleted messages",
    );
    expect(documentMarkdown(publicPage("/docs/cli"))).toContain(
      "- `audit.list` (workspace-admin (owner, admin)): `GET /v1/audit`. List workspace audit events in reverse time order",
    );
  });

  test("each tool, route and command says what it does in more than one word", () => {
    const entries = PUBLIC_PATHS.flatMap((path) =>
      publicDocument(path).blocks.flatMap((block) =>
        block.kind === "reference" ? block.entries : [],
      ),
    );
    expect(entries.length).toBeGreaterThan(400);
    expect(
      entries
        .filter(({ summary }) => !/^[A-Z]\S* \S/.test(summary))
        .map(({ name, summary }) => `${name}: ${summary}`),
    ).toEqual([]);
  });

  test("the closed part of a tool holds its input schema", async () => {
    const row = rowOf(await viewHtml("/docs/mcp"), "whoami");
    const { inputSchema } =
      REFERENCE.mcpTools.find(({ name }) => name === "whoami") ?? {};
    expect(row).toContain("hidden");
    expect(JSON.parse(pageText(partOf(row, /<pre.*?<\/pre>/s)))).toEqual(
      inputSchema,
    );
  });
});

test("the guide for an own agent shows its first group of recipes before any script runs", async () => {
  const [group] = SELF_MADE_RECIPE_GROUPS;
  if (group === undefined) throw new Error("Add a group of recipes");
  const shown = plainWords(
    pageText(await htmlWithoutScripts("/docs/agents/custom")),
  );
  const texts = [
    group.title,
    group.summary,
    ...group.endpoints,
    group.authNote,
    ...recipeSamples(group).map(({ code }) => code),
  ].map(plainWords);
  expect(texts.filter((text) => !shown.includes(text))).toEqual([]);
});

describe("[control:public-api-index] the API index and its group pages", () => {
  test("each route is one time in the index, in its group, and leads to the same route on the group page", async () => {
    const index = await viewHtml("/docs/api");
    const sections = [
      ...index.matchAll(/<section><h2 id="([^"]+)".*?<\/section>/gs),
    ];
    const routes = sections.flatMap(([section, group]) =>
      [
        ...section.matchAll(
          /<li id="([^"]+)" class="relative .*?href="([^"]+)"[^>]*>(.*?)<\/a>/gs,
        ),
      ].map(([, id = "", href, name = ""]) => ({
        group,
        id,
        href,
        name: pageText(name),
      })),
    );
    expect(routes.map(({ name }) => name).toSorted()).toEqual(
      API_ROUTES.toSorted(),
    );
    const pages = new Map(
      await Promise.all(
        API_RESOURCES.map(
          async (group) =>
            [group, await viewHtml(`/docs/api/${group}`)] as const,
        ),
      ),
    );
    const wrong = routes.filter(({ group = "", id, href, name }) => {
      const page = pages.get(group) ?? "";
      return (
        href !== `/docs/api/${group}#${id}` ||
        page.split(` id="${id}"`).length !== 2 ||
        !pageText(rowOf(page, id)).startsWith(`${name} `)
      );
    });
    expect(wrong).toEqual([]);
  });

  const codesOf = (row: string): readonly unknown[] =>
    [...row.matchAll(/<pre.*?<\/pre>/gs)].map(([code]) =>
      JSON.parse(pageText(code)),
    );

  test("an open route names each parameter with its place, whether the route needs it, and its type", async () => {
    const row = rowOf(await viewHtml("/docs/api/messages"), "get-v1-messages");
    const parameters = [
      ...partOf(row, /<dl.*?<\/dl>/s).matchAll(/<dt.*?<\/dt>.*?(?=<dt|$)/gs),
    ].map(([parameter]) => pageText(parameter));
    expect(parameters).toEqual([
      "x-nech-workspace-id Header, required, UUID Target Workspace UUID for tenant authorization",
      "conversationId Query, required, UUID",
      "beforeSequence Query, optional, whole number as a string",
      "label Query, optional, string",
      "limit Query, optional, integer from 1 to 100",
    ]);
  });

  test("the body and the responses of a route are two closed parts of its row", async () => {
    const row = rowOf(await viewHtml("/docs/api/messages"), "post-v1-messages");
    const { requestBody, responses } =
      REFERENCE.openapi.paths["/v1/messages"].post;
    expect(codesOf(row)).toEqual([requestBody, responses]);
    expect(
      [
        ...row.matchAll(
          /<button[^>]*aria-expanded="false"[^>]*>(.*?)<\/button>/gs,
        ),
      ]
        .slice(1)
        .map(([, name = ""]) => pageText(name)),
    ).toEqual([
      "Body application/json",
      `Responses ${Object.keys(responses).join(", ")}`,
    ]);
    expect(pageText(row)).toContain(
      "Operation messages.send, MCP tool messages_send.",
    );
    expect(row).toContain('href="/docs/mcp#messages_send"');
    expect(row).not.toContain("https://api.nech.ai/openapi.json");
  });

  test("a long response schema is left to the OpenAPI file, and the status stays", async () => {
    const row = rowOf(await viewHtml("/docs/api/messages"), "get-v1-messages");
    const { responses } = REFERENCE.openapi.paths["/v1/messages"].get;
    expect(codesOf(row)).toEqual([
      { ...responses, "200": { description: responses["200"].description } },
    ]);
    expect(row).toContain(
      '<p>The schema of the <code>200</code> response is long. Read it in the <a href="https://api.nech.ai/openapi.json">OpenAPI file</a>.</p>',
    );
  });

  test("each group has a static page, and another name answers 404", async () => {
    expect(dynamicParams).toBe(false);
    expect(generateStaticParams()).toEqual(
      API_RESOURCES.map((group) => ({ group })),
    );
    for (const group of ["", "no-such-group", "Messages", "messages/extra"])
      await expect(
        ApiGroupPage({ params: Promise.resolve({ group }) }),
      ).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  test("the docs navigation marks the API reference on a group page", () => {
    expect(currentDocsHref("/docs/api/memories", DOCS_GROUPS)).toBe(
      "/docs/api",
    );
  });
});
