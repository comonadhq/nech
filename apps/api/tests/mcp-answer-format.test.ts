import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  createAppRouter,
  isMcpProjectedMeta,
  listProjectedDoors,
} from "../src/router";
import { field, record } from "./b17-connect-routes.test";
import { rpc, withMcp, type Fixture } from "./b18-mcp-sessions.test";

const MCP_URL = "https://api.acme-agent.dev/mcp";
const CLOSED = '"additionalProperties":false';

type Answer = Record<string, unknown>;

function addNewFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(addNewFields);
  if (typeof value !== "object" || value === null) return value;
  return {
    ...Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, addNewFields(inner)]),
    ),
    fieldOfALaterVersion: { note: "new" },
  };
}

async function withOldList(
  f: Fixture,
  laterVersion: (answer: Answer) => Answer,
  run: (client: Client) => Promise<void>,
) {
  const client = new Client({ name: "app-with-an-old-list", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: {
      headers: {
        authorization: "Bearer " + f.human,
        "x-nech-workspace-id": f.ws,
      },
    },
    fetch: async (input, init) => {
      const request = new Request(String(input), init);
      const isCall =
        request.method === "POST" &&
        record(await request.clone().json()).method === "tools/call";
      const response = await f.app.fetch(request);
      if (!isCall) return response;
      const message = record(await response.json());
      const result = record(message.result);
      return Response.json({
        ...message,
        result: {
          ...result,
          structuredContent: laterVersion(record(result.structuredContent)),
        },
      });
    },
  });
  try {
    await client.connect(transport);
    await client.listTools();
    await run(client);
  } finally {
    await client.close();
  }
}

test("[control:mcp-new-field] an app with an old list accepts an answer with new fields at each depth", () =>
  withMcp(async (f) => {
    const sent: Answer[] = [];
    await f.message();
    await withOldList(
      f,
      (answer) => {
        const later = record(addNewFields(answer));
        sent.push(later);
        return later;
      },
      async (client) => {
        const accepted = [
          await client.callTool({ name: "whoami", arguments: {} }),
          await client.callTool({
            name: "workspaces_shell",
            arguments: { includeDirectory: true },
          }),
          await client.callTool({
            name: "messages_list",
            arguments: { conversationId: f.channel },
          }),
        ];
        expect(
          accepted.map(({ structuredContent }) => structuredContent),
        ).toEqual(sent);
        expect(sent.map((answer) => JSON.stringify(answer))).toEqual([
          expect.stringMatching(/"participant":\{[^{]*"fieldOfALaterVersion"/u),
          expect.stringMatching(
            /"knowledgeDomains":[^{]*"fieldOfALaterVersion"/u,
          ),
          expect.stringMatching(/"blocks":\[\{[^{]*"fieldOfALaterVersion"/u),
        ]);
      },
    );
  }));

test("[control:mcp-new-value] an app with an old list accepts a new word of a known list and a new kind of block", () =>
  withMcp(async (f) => {
    await f.message();
    const block = { type: "block_of_a_later_version", options: ["A", "B"] };
    await withOldList(
      f,
      (answer) => {
        const { messages } = answer;
        if (!Array.isArray(messages)) throw new Error("expected messages");
        return {
          ...answer,
          messages: messages.map((message) => ({
            ...record(message),
            kind: "kind_of_a_later_version",
            blocks: [block],
          })),
        };
      },
      async (client) => {
        const { structuredContent } = await client.callTool({
          name: "messages_list",
          arguments: { conversationId: f.channel },
        });
        expect(record(structuredContent).messages).toEqual([
          expect.objectContaining({
            kind: "kind_of_a_later_version",
            blocks: [block],
          }),
        ]);
      },
    );
  }));

test("[control:mcp-known-field] the same app still refuses a known field with a wrong type", () =>
  withMcp((f) =>
    withOldList(
      f,
      (answer) => ({
        ...answer,
        participant: { ...record(answer.participant), displayName: 7 },
      }),
      async (client) => {
        await expect(
          client.callTool({ name: "whoami", arguments: {} }),
        ).rejects.toThrow("/participant/displayName must be string");
      },
    ),
  ));

test("[control:mcp-open-answers] each answer format of the list is open at each depth, and the inputs and the API reference keep the closed ones", () =>
  withMcp(async (f) => {
    const listed = await f.stateless.request(MCP_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + f.human,
        "x-nech-workspace-id": f.ws,
      },
      body: JSON.stringify(rpc("tools/list")),
    });
    const { tools } = record(record(await listed.json()).result);
    if (!Array.isArray(tools)) throw new Error("tools/list gave no list");
    const formats = new Map(
      tools.map(record).map((tool) => [field(tool, "name"), tool]),
    );
    const contracts = listProjectedDoors(createAppRouter()).flatMap(
      ({ meta }) =>
        isMcpProjectedMeta(meta) && formats.has(meta.mcp.name) ? [meta] : [],
    );
    expect(contracts).toHaveLength(formats.size);
    for (const { mcp, contract } of contracts) {
      const { inputSchema, outputSchema } = record(formats.get(mcp.name));
      expect(inputSchema).toEqual({
        type: "object",
        ...(mcp.inputJsonSchema ?? contract.inputJsonSchema),
      });
      if ("contentOnly" in mcp) {
        expect(outputSchema).toBeUndefined();
        continue;
      }
      expect(JSON.stringify(outputSchema)).not.toContain(CLOSED);
      expect(JSON.stringify(outputSchema)).not.toContain('"oneOf"');
      expect(JSON.stringify(outputSchema)).not.toMatch(
        /"type":"string","enum"|"enum":\["/u,
      );
      expect(JSON.stringify(contract.outputJsonSchema)).toContain(CLOSED);
    }
  }));

test("[control:mcp-own-answer] Nech sends no answer with a field that its own contract does not have", () =>
  withMcp(async (f) => {
    const read = f.hooks.read;
    f.hooks.read = async (...args) => {
      const result = await read(...args);
      return result.ok
        ? { ok: true, value: Object.assign(result.value, { secret: "x" }) }
        : result;
    };
    const answer = record(
      await (
        await f.post(
          await f.open(),
          rpc("tools/call", { name: "inbox_poll", arguments: {} }),
        )
      ).json(),
    );
    expect(record(answer.result)).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message: "internal server error",
            },
          }),
        },
      ],
    });
  }));
