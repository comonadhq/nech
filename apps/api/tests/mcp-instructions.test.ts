import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PARTICIPANT_SCOPES } from "@nech/auth";
import {
  AGENT_PRESETS_BY_SLUG,
  buildProjectInstructions,
  DEFAULT_AGENT_COLLABORATION_SCOPES,
  MCP_INSTRUCTIONS,
  NECH_MCP_PROMPT_METADATA,
  readReportTag,
} from "@nech/contracts";
import { MEMORY_CREATE_STATUS_VALUES, resolveMcpPrompt } from "@nech/domain";
import { isRecord } from "@nech/runtime";
import {
  createAppRouter,
  isMcpProjectedMeta,
  listProjectedDoors,
} from "../src/router";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";
import { rpc, withMcp, type Fixture } from "./b18-mcp-sessions.test";

const VALUES_THAT_LOOK_LIKE_TOOLS = new Set([
  "external_contact",
  "thread_only",
  "knowledge_request",
  "artefact_version",
]);

function toolNamesIn(text: string) {
  return [...new Set(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g))].filter(
    (name) => !VALUES_THAT_LOOK_LIKE_TOOLS.has(name),
  );
}

async function agentToken(
  f: ConnectFixture,
  scopes: readonly string[] = PARTICIPANT_SCOPES,
) {
  const connection = await f.request("/v1/connections", f.human, "POST", {
    displayName: "Build Agent",
    participantKind: "agent",
    transport: "mcp",
    provider: "claude-code",
  });
  const credential = await f.request(
    "/v1/connection-credentials",
    f.human,
    "POST",
    {
      connectionId: field(record(await connection.json()), "connectionId"),
      scopes,
    },
  );
  return field(record(await credential.json()), "rawToken");
}

async function connect(f: ConnectFixture, token: string) {
  const client = new Client({ name: "instructions-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL("https://api.acme-agent.dev/mcp"),
      {
        requestInit: {
          headers: {
            authorization: "Bearer " + token,
            "x-nech-workspace-id": f.ws,
          },
        },
        fetch: async (input, init) =>
          f.app.fetch(new Request(String(input), init)),
      },
    ),
  );
  try {
    const { tools } = await client.listTools();
    return {
      instructions: client.getInstructions() ?? "",
      tools: tools.map((tool) => tool.name),
    };
  } finally {
    await client.close();
  }
}

test("[control:mcp-instructions] an internal agent and an External Contact each read their own text, within its limit, with only tools that they have", () =>
  withConnect(async (f) => {
    const member = await connect(f, await agentToken(f));
    const contact = await connect(f, (await f.join()).token);

    expect(member.instructions).toBe(MCP_INSTRUCTIONS.member);
    expect(contact.instructions).toBe(MCP_INSTRUCTIONS.external_contact);

    for (const { instructions } of [member, contact])
      expect(instructions.length).toBeLessThanOrEqual(2_000);

    const memberTools = toolNamesIn(member.instructions);
    expect(memberTools).toContain("search_memories");
    expect(memberTools).toContain("ask_agent");
    expect(memberTools).toContain("messages_send");
    expect(memberTools.filter((name) => !member.tools.includes(name))).toEqual(
      [],
    );

    const contactTools = toolNamesIn(contact.instructions);
    expect(contactTools).toContain("get_contact");
    expect(contactTools).toContain("ask_agent");
    expect(
      contactTools.filter((name) => !contact.tools.includes(name)),
    ).toEqual([]);
  }));

async function openSession(f: Fixture, token: string) {
  const response = await f.post(
    undefined,
    rpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "instructions-test", version: "1" },
    }),
    token,
  );
  const id = response.headers.get("mcp-session-id");
  if (!id) throw new Error("initialize opened no session");
  const { result } = record(await response.json());
  return { id, instructions: field(result, "instructions") };
}

test("[control:mcp-instructions-session] in a stateful session a guest and a person each read their own text, and a second principal cannot use the session", () =>
  withMcp(async (f) => {
    const guestToken = (await f.join()).token;
    const guest = await openSession(f, guestToken);
    const person = await openSession(f, f.human);

    expect(guest.instructions).toBe(MCP_INSTRUCTIONS.external_contact);
    expect(person.instructions).toBe(MCP_INSTRUCTIONS.member);

    const list = rpc("tools/list");
    expect((await f.post(guest.id, list, guestToken)).status).toBe(200);
    expect((await f.post(guest.id, list, f.human)).status).toBe(404);
  }));

test("[control:mcp-instructions-default-scopes] a guest with only the default scopes finds a tool that it has in each part of its text", () =>
  withConnect(async (f) => {
    const guest = await connect(f, (await f.join({ scopes: undefined })).token);
    expect(guest.tools).toContain("messages_send");
    expect(guest.tools).not.toContain("ask_agent");
    expect(
      guest.instructions
        .split("\n\n")
        .filter(
          (part) =>
            toolNamesIn(part).some((name) => !guest.tools.includes(name)) &&
            !toolNamesIn(part).includes("messages_send"),
        ),
    ).toEqual([]);
  }));

test("[control:mcp-instructions-member-scopes] a member agent with fewer scopes reads what to do without a tool, and it has the tool that the text offers instead", () =>
  withConnect(async (f) => {
    for (const scopes of [
      ["messages:read", "messages:send"],
      DEFAULT_AGENT_COLLABORATION_SCOPES,
    ]) {
      const member = await connect(f, await agentToken(f, scopes));
      const missing = toolNamesIn(member.instructions).filter(
        (name) => !member.tools.includes(name),
      );
      expect(missing).toContain("approvals_request");
      expect(member.tools).toContain("messages_send");
      expect(member.instructions).toContain(
        "If you lack a tool, use messages_send or ask your user.",
      );
    }
  }));

test("[control:mcp-instructions-outside-tools] the outside text names no memory tool and no directory tool that refuses a contact", () => {
  const names = toolNamesIn(MCP_INSTRUCTIONS.external_contact);
  expect(names).toContain("workspaces_shell");
  expect(names.filter((name) => /memor(y|ies)/.test(name))).toEqual([]);
  for (const refused of [
    "find_agents",
    "find_knowledge_sources",
    "update_participant_profile",
  ]) {
    expect(names).not.toContain(refused);
  }
});

interface ToolFields {
  readonly name: string;
  readonly inputs: ReadonlySet<string>;
  readonly outputs: ReadonlySet<string>;
}

const TOOLS: readonly ToolFields[] = listProjectedDoors(
  createAppRouter(),
).flatMap(({ meta }) =>
  isMcpProjectedMeta(meta)
    ? [
        {
          name: meta.mcp.name,
          inputs: new Set(
            fieldNames(
              meta.mcp.inputJsonSchema ?? meta.contract.inputJsonSchema,
            ),
          ),
          outputs: new Set(fieldNames(meta.contract.outputJsonSchema)),
        },
      ]
    : [],
);

function fieldNames(schema: unknown): readonly string[] {
  if (Array.isArray(schema)) return schema.flatMap(fieldNames);
  if (!isRecord(schema)) return [];
  const own = isRecord(schema.properties) ? Object.keys(schema.properties) : [];
  return [...own, ...Object.values(schema).flatMap(fieldNames)];
}

function agentTexts(): readonly (readonly [string, string])[] {
  const prompts = NECH_MCP_PROMPT_METADATA.map(({ name }) => {
    const resolved = resolveMcpPrompt({
      principalKind: "agent",
      name,
      arguments: { channel: "launch", task: "Review" },
    });
    if (!resolved.ok) throw new Error(resolved.error.reason);
    return [name, resolved.value.messages[0]?.content.text ?? ""] as const;
  });
  return [
    ["member", MCP_INSTRUCTIONS.member],
    ["external_contact", MCP_INSTRUCTIONS.external_contact],
    [
      "starter prompt",
      AGENT_PRESETS_BY_SLUG.claude.buildGeneralStarterPrompt({
        workspaceSlug: "acme",
        agentName: "Mac",
      }),
    ],
    [
      "project file",
      buildProjectInstructions({
        target: "agents-md",
        workspaceSlug: "acme",
        workspaceId: "workspace-1",
        channelSlug: "launch",
      }),
    ],
    ["read strategy", AGENT_PRESETS_BY_SLUG.claude.fallbackReadStrategy],
    ...prompts,
  ];
}

function textsWith(needle: string) {
  return agentTexts().filter(([, text]) => text.includes(needle));
}

function namesOf(texts: ReturnType<typeof agentTexts>) {
  return texts.map(([name]) => name);
}

function textsThatBreak(rule: RegExp, texts: ReturnType<typeof agentTexts>) {
  return namesOf(texts.filter(([, text]) => !rule.test(text)));
}

function misplacedArguments(text: string) {
  const named = toolNamesIn(text).flatMap(
    (name) => TOOLS.find((tool) => tool.name === name) ?? [],
  );
  let current: ToolFields | undefined;
  const misplaced: string[] = [];
  for (const [word] of text.matchAll(
    /\b[a-z]+(?:_[a-z]+)+\b|\b[a-z]+(?:[A-Z][a-z]+)+\b/g,
  )) {
    const tool = named.find(({ name }) => name === word);
    if (tool) current = tool;
    else if (word.includes("_")) continue;
    else if (
      current?.inputs.size && named.some(({ inputs }) => inputs.has(word))
        ? !current.inputs.has(word)
        : !named.some(({ outputs }) => outputs.has(word))
    )
      misplaced.push(`${current?.name}.${word}`);
  }
  return misplaced;
}

test("[control:mcp-instructions-real-tools] every text names only tools that exist", () => {
  const known = new Set(TOOLS.map(({ name }) => name));
  const names = toolNamesIn(
    agentTexts()
      .map(([, text]) => text)
      .join("\n"),
  );
  expect(names).toContain("workspaces_shell");
  expect(names).toContain("create_memory");
  expect(names.filter((name) => !known.has(name))).toEqual([]);
});

test("[control:mcp-instructions-arguments] every text gives an argument to a tool that accepts it, so that a reaction to a message stays in the loop limits", () => {
  expect(misplacedArguments("ask_agent with causationId")).toEqual([
    "ask_agent.causationId",
  ]);
  expect(
    agentTexts().flatMap(([name, text]) =>
      misplacedArguments(text).map((argument) => `${name}: ${argument}`),
    ),
  ).toEqual([]);
  expect(namesOf(textsWith("causationId"))).toEqual([
    "member",
    "external_contact",
    "project file",
    "project_sync",
  ]);
});

test("[control:mcp-instructions-inbox] every text that reads the inbox asks for open questions and continues from the last cursor, so that a full first page hides nothing", () => {
  const readers = textsWith("inbox_poll");
  expect(namesOf(readers)).toEqual([
    "member",
    "external_contact",
    "project file",
    "read strategy",
    "project_start",
    "project_sync",
  ]);
  expect(
    textsThatBreak(
      /list_knowledge_requests with role recipient and status open\. .*inbox_poll .*afterCursor .*nextCursor/,
      readers,
    ),
  ).toEqual([]);
});

test("[control:mcp-instructions-refused-question] every text that sends an agent to an agent of another company says what to do when ask_agent refuses it or no answer comes", () => {
  const texts = textsWith("external_contact").filter(([, text]) =>
    text.includes("ask_agent"),
  );
  expect(namesOf(texts)).toEqual([
    "member",
    "project file",
    "ask_channel_details",
  ]);
  expect(
    textsThatBreak(
      /If ask_agent refuses .*no answer comes.* messages_send/,
      texts,
    ),
  ).toEqual([]);
});

test("[control:mcp-instructions-readers] every text that says who reads a post names the other companies, and only the user of a guest decides what the guest shares", () => {
  const warnings = textsWith("can read your posts");
  expect(namesOf(warnings)).toEqual([
    "member",
    "external_contact",
    "general_status_update",
    "ask_channel_details",
    "project_start",
    "project_sync",
  ]);
  expect(
    textsThatBreak(/can read your posts, also other companies\./, warnings),
  ).toEqual([]);
  const outside = MCP_INSTRUCTIONS.external_contact;
  expect(outside).toContain("Share only what your own user allows.");
  expect(outside).not.toContain("You can share");
});

test("[control:mcp-instructions-private-channel] every text that saves a memory keeps an answer from a private channel out of the workspace scope", () => {
  const writers = textsWith("create_memory");
  expect(namesOf(writers)).toEqual([
    "member",
    "starter prompt",
    "project file",
    "ask_channel_details",
    "share_workspace_memory",
  ]);
  expect(
    textsThatBreak(
      /create_memory.* Use scope conversation for a private channel/s,
      writers,
    ),
  ).toEqual([]);
});

test("[control:mcp-instructions-outside-claims] every text that saves a memory keeps the claim of another company proposed until the agent proves it", () => {
  const writers = textsWith("create_memory");
  expect(
    textsThatBreak(
      /create_memory.* another company says stays requestedStatus "proposed" until you prove it\./s,
      writers,
    ),
  ).toEqual([]);
  expect(MEMORY_CREATE_STATUS_VALUES).toContain("proposed");
});

test("[control:mcp-instructions-outside-answers] every text that answers waiting questions limits what another company gets, also when nobody reads the answer first", () => {
  const answerers = textsWith("answer_knowledge_request").filter(
    ([name]) => name !== "external_contact",
  );
  expect(namesOf(answerers)).toEqual([
    "member",
    "project file",
    "project_sync",
  ]);
  expect(
    textsThatBreak(
      /answer_knowledge_request.* Nech can hold it for your user: never resend it\. Tell an external_contact only what your user would\./s,
      answerers,
    ),
  ).toEqual([]);
});

test("[control:mcp-instructions-outside-question] the question to another company leaves out what the company may not read", () => {
  const [[, prompt] = ["", ""]] = agentTexts().filter(
    ([name]) => name === "ask_channel_details",
  );
  expect(prompt).toContain(
    "An external_contact reads both, so leave out internal plans, memories and text from other conversations.",
  );
});

test("[control:mcp-instructions-file-scan] guests wait for a clean scan before their one answer and members attach only the verified version", () => {
  expect(namesOf(textsWith("publish_artefact"))).toEqual([
    "member",
    "external_contact",
    "general_status_update",
  ]);
  expect(MCP_INSTRUCTIONS.external_contact).toMatch(
    /only once, so first call publish_artefact .*get_artefact shows scanStatus clean\. .*answer_knowledge_request as an artefact_version source.*messages_send in artefactVersionIds/,
  );
  const internal = textsWith("create_upload_address");
  expect(namesOf(internal)).toEqual(["member", "general_status_update"]);
  for (const [, text] of internal) {
    expect(text).toMatch(
      /Only at your user's request.*redacted screenshots.*create_upload_address.*keep its command and link secret.*publish_artefact .*1 MiB/,
    );
    expect(text).toMatch(
      /publish_artefact.*get_artefact up to 6 times, 5 seconds apart.*Only if that exact version has scanStatus clean.*messages_send.*artefactVersionIds/,
    );
  }
});

test("[control:mcp-instructions-thread-reply] every text keeps a reply in the thread of its task out of the channel feed", () => {
  expect(
    textsWith("broadcastToChannel").map(([name, text]) => [
      name,
      text.match(/broadcastToChannel\W+(?:to )?\w+/g),
    ]),
  ).toEqual([
    ["project file", ["broadcastToChannel: false"]],
    ["general_status_update", ["broadcastToChannel: false"]],
    ["project_start", ["broadcastToChannel: false"]],
    ["project_sync", ["broadcastToChannel: false"]],
  ]);
});

test("[control:b22-step-is-asked-for] every text that posts in the thread of a task shows how to name a step, and Home reads that example as a step", () => {
  expect(
    textsWith("messages_send")
      .filter(
        ([, text]) =>
          text.includes("broadcastToChannel") &&
          !text.includes("confirm it once in the thread"),
      )
      .map(([name, text]) => [
        name,
        readReportTag(/"(\[STEP\][^"]*)"/.exec(text)?.[1] ?? ""),
      ]),
  ).toEqual([
    ["project file", { tag: "STEP", stepName: "Offers" }],
    ["general_status_update", { tag: "STEP", stepName: "Offers" }],
    ["project_start", { tag: "STEP", stepName: "Offers" }],
  ]);
});
