import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PARTICIPANT_SCOPES } from "@nech/auth";
import {
  buildMcpInstructions,
  MCP_INSTRUCTIONS_MAX_CHARS,
} from "@nech/contracts";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const VALUES_THAT_LOOK_LIKE_TOOLS = new Set([
  "external_contact",
  "thread_only",
]);

function toolNamesIn(text: string) {
  return [...new Set(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g))].filter(
    (name) => !VALUES_THAT_LOOK_LIKE_TOOLS.has(name),
  );
}

async function agentToken(f: ConnectFixture) {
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
      scopes: PARTICIPANT_SCOPES,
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

    expect(member.instructions).toBe(buildMcpInstructions("member"));
    expect(contact.instructions).toBe(buildMcpInstructions("external_contact"));

    expect(member.instructions.length).toBeLessThanOrEqual(
      MCP_INSTRUCTIONS_MAX_CHARS.member,
    );
    expect(contact.instructions.length).toBeLessThanOrEqual(
      MCP_INSTRUCTIONS_MAX_CHARS.external_contact,
    );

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

test("[control:mcp-instructions] the outside text names no memory tool and no directory tool that refuses a contact", () => {
  const names = toolNamesIn(buildMcpInstructions("external_contact"));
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
