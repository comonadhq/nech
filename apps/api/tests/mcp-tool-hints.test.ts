import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { PARTICIPANT_SCOPES } from "@nech/auth";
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
import { rpc } from "./b18-mcp-sessions.test";

const TOOL_DOORS = listProjectedDoors(createAppRouter()).flatMap(({ meta }) =>
  isMcpProjectedMeta(meta) ? [meta] : [],
);

async function mcp(
  f: ConnectFixture,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
) {
  const response = await f.request("/mcp", token, "POST", rpc(method, params));
  expect(response.status).toBe(200);
  return record(record(await response.json()).result);
}

async function callTool(
  f: ConnectFixture,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const result = await mcp(f, token, "tools/call", { name, arguments: args });
  if (result.isError === true)
    throw new Error(name + ": " + JSON.stringify(result.content));
  return record(result.structuredContent ?? result);
}

async function listTools(f: ConnectFixture, token: string) {
  const { tools } = await mcp(f, token, "tools/list");
  if (!Array.isArray(tools)) throw new Error("tools/list gave no list");
  return new Map(tools.map((tool) => [field(tool, "name"), record(tool)]));
}

async function joinAgent(f: ConnectFixture) {
  const connection = record(
    await (
      await f.request("/v1/connections", f.human, "POST", {
        displayName: "Build Agent",
        participantKind: "agent",
        transport: "mcp",
        provider: "claude-code",
      })
    ).json(),
  );
  const credential = await f.request(
    "/v1/connection-credentials",
    f.human,
    "POST",
    {
      connectionId: field(connection, "connectionId"),
      scopes: PARTICIPANT_SCOPES,
    },
  );
  const participantId = field(connection, "participantId");
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.channel},${participantId},'member')`;
  return {
    participantId,
    token: field(record(await credential.json()), "rawToken"),
  };
}

const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};
const ADDS = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};
const CHANGES = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};
const OPENS = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
};

const REVIEWED_AS_ADDING = new Set([
  "accept_handoff",
  "accept_request",
  "answer_knowledge_request",
  "approvals_request",
  "ask_agent",
  "ask_handoff_clarification",
  "ask_request_input",
  "claim_request",
  "conversations_create_dm",
  "create_handoff",
  "create_memory",
  "export_handoff",
  "extract_memory_candidates",
  "messages_react",
  "messages_send",
  "messages_schedule",
  "provide_handoff_clarification",
  "provide_request_input",
  "respond_to_request",
  "return_handoff_result",
  "requests_create_batch",
  "send_request",
]);
const REVIEWED_AS_OPENING = new Set([
  "create_share_link",
  "create_upload_address",
  "set_contact_webhook",
  "workspaces_create_invite",
]);

function hintsFor(name: string, method: string, isGuest: boolean) {
  if (method === "GET") return READS;
  if (REVIEWED_AS_OPENING.has(name)) return OPENS;
  if (REVIEWED_AS_ADDING.has(name)) return isGuest ? OPENS : ADDS;
  return CHANGES;
}

test("[control:mcp-tool-hints] a person, an AI and a guest get a title and three explicit hints with each tool", () =>
  withConnect(async (f) => {
    const agent = await listTools(f, (await joinAgent(f)).token);
    const guest = await listTools(f, (await f.join()).token);
    const person = await listTools(f, f.human);

    expect(guest.has("get_contact")).toBe(true);
    expect(guest.has("connections_create_sandbox_token")).toBe(false);
    expect(agent.has("connections_create_sandbox_token")).toBe(true);
    expect(agent.has("get_contact")).toBe(false);
    for (const listed of [agent, guest, person]) {
      const doors = TOOL_DOORS.filter(({ mcp }) => listed.has(mcp.name));
      expect(doors).toHaveLength(listed.size);
      for (const { mcp, rest } of doors) {
        const tool = listed.get(mcp.name);
        expect(tool?.title).toBe(mcp.title);
        expect({ name: mcp.name, hints: tool?.annotations }).toEqual({
          name: mcp.name,
          hints: hintsFor(mcp.name, rest.method, listed === guest),
        });
      }
    }
    expect(new Set(TOOL_DOORS.map(({ mcp }) => mcp.title)).size).toBe(
      TOOL_DOORS.length,
    );
  }));

test("[control:mcp-effect-destructive] a new tool that says that it only adds, or that opens Nech, needs a place on the reviewed list", () => {
  const namesWith = (effect: string) =>
    new Set(
      TOOL_DOORS.filter(({ mcp }) => mcp.writes === effect).map(
        ({ mcp }) => mcp.name,
      ),
    );
  expect(namesWith("adds")).toEqual(REVIEWED_AS_ADDING);
  expect(namesWith("opens")).toEqual(REVIEWED_AS_OPENING);
  expect(namesWith("changes")).toContain("publish_artefact");
});

async function fillWorkspace(
  f: ConnectFixture,
  agent: Awaited<ReturnType<typeof joinAgent>>,
) {
  const conversationId = f.channel;
  async function add(name: string, args: Record<string, unknown>) {
    return callTool(f, agent.token, name, {
      ...args,
      idempotencyKey: randomUUID(),
    });
  }
  const messageId = field(
    await add("messages_send", {
      conversationId,
      blocks: [{ type: "text", text: "The export runs each night" }],
    }),
    "id",
  );
  const approval = await add("approvals_request", {
    conversationId,
    action: "deploy",
    parameters: { commit: "8aa9f4ec" },
    requiredApproverParticipantId: f.owner,
    reason: "A release",
    consequences: "The new version is live",
  });
  const { request } = await add("send_request", {
    conversationId,
    assigneeParticipantId: f.owner,
    title: "Read the export",
    body: "Read the export of last night",
  });
  const { handoff } = await add("create_handoff", {
    conversationId,
    recipientParticipantId: f.owner,
    title: "Export",
    objective: "Repair the export",
    summary: "It fails each night",
    expectedResult: "A complete file",
  });
  const handoffId = field(handoff, "id");
  const { export: handoffExport } = await add("export_handoff", { handoffId });
  const { request: question } = await add("ask_agent", {
    conversationId,
    recipientParticipantId: f.owner,
    question: "When does the export run?",
    purpose: "Plan the release",
  });
  const { record: memory } = await add("create_memory", {
    scope: "conversation",
    conversationId,
    kind: "fact",
    title: "The export runs each night",
  });
  await f.invite();
  await callTool(f, f.human, "workspaces_create_invite", { role: "member" });
  async function addFile(filename: string, type: string) {
    const artefactId = randomUUID();
    const versionId = randomUUID();
    await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number) values (${artefactId},${f.ws},${conversationId},${agent.participantId},${filename},1)`;
    await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
      values (${versionId},${f.ws},${conversationId},${artefactId},1,${agent.participantId},${filename},${type},${type},128,repeat('a',64),'artefacts',${[f.ws, artefactId, versionId].join("/")},'clean',now(),${filename},repeat('b',64))`;
    return artefactId;
  }
  const memoryId = field(memory, "id");
  return {
    messages_list: { conversationId },
    channel_sync_list: { conversationId },
    messages_list_scheduled: { conversationId },
    connections_list_sandbox_tokens: {},
    messages_list_thread: { conversationId, threadRootMessageId: messageId },
    messages_list_revisions: { conversationId, messageId },
    messages_search: { query: "export" },
    workspaces_shell: {},
    workspaces_list_invites: {},
    list_share_links: {},
    get_channel_instructions: { conversationId },
    inbox_poll: {},
    inbox_wait: { timeoutSeconds: 0 },
    approvals_get: { approvalId: field(approval, "approvalId") },
    approvals_list: {},
    policies_get_effective: { conversationId },
    list_requests: {},
    get_request_status: { requestId: field(request, "id") },
    list_artefacts: {},
    get_artefact: {
      artefactId: await addFile("log.md", "text/markdown"),
      includeContent: true,
    },
    view_artefact: {
      artefactId: await addFile("offer.pdf", "application/pdf"),
    },
    list_handoffs: {},
    get_handoff: { handoffId },
    get_handoff_export: { handoffId, exportId: field(handoffExport, "id") },
    whoami: {},
    get_participant: { participantId: f.owner },
    find_agents: {},
    find_knowledge_sources: { domains: ["billing"] },
    list_knowledge_requests: {},
    get_knowledge_request: { knowledgeRequestId: field(question, "id") },
    list_memories: {},
    get_memory: { memoryId },
    search_memories: { text: "export" },
    list_memory_versions: { memoryId },
    list_memory_conflicts: {},
  };
}

async function digestTables({ admin, ws }: ConnectFixture) {
  const tables = await admin<{ name: string; owner: string }[]>`
    select format('%I.%I', c.table_schema, c.table_name) as name, c.column_name as owner
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema in ('public', 'private') and t.table_type = 'BASE TABLE'
      and (c.column_name = 'workspace_id' or (c.table_name = 'workspaces' and c.column_name = 'id'))`;
  const digests = new Map<string, unknown>();
  for (const { name, owner } of tables) {
    const [row] = await admin.unsafe(
      `select md5(string_agg(md5(t::text), '' order by md5(t::text))) as digest from ${name} t where ${owner} = $1`,
      [ws],
    );
    digests.set(name, row?.digest);
  }
  return digests;
}

async function tablesChangedBy(f: ConnectFixture, run: () => Promise<void>) {
  const before = await digestTables(f);
  await run();
  const after = await digestTables(f);
  return [...after.keys()]
    .filter((name) => before.get(name) !== after.get(name))
    .sort();
}

test(
  "[control:mcp-read-writes-nothing] each tool that says that it reads changes no row, except the Audit Event of a file and the rate limit of a guest",
  () =>
    withConnect(async (f) => {
      const agent = await joinAgent(f);
      const guest = await f.join();
      const reads = new Map<string, Record<string, unknown>>(
        Object.entries(await fillWorkspace(f, agent)),
      );
      expect([...reads.keys(), "get_contact"].sort()).toEqual(
        TOOL_DOORS.filter(({ mcp }) => mcp.writes === undefined)
          .map(({ mcp }) => mcp.name)
          .sort(),
      );

      expect(
        await tablesChangedBy(f, async () => {
          for (const [name, args] of reads)
            await callTool(
              f,
              name === "workspaces_list_invites" ? f.human : agent.token,
              name,
              args,
            );
        }),
      ).toEqual(["public.audit_events"]);
      expect(
        await tablesChangedBy(f, async () => {
          await callTool(f, guest.token, "get_contact");
        }),
      ).toEqual(["private.contact_rate_limits"]);
      expect(
        await tablesChangedBy(f, async () => {
          await callTool(f, agent.token, "conversations_mark_read", {
            conversationId: f.channel,
          });
        }),
      ).toContain("public.conversation_members");
    }),
  30_000,
);

test("[control:sandbox-mcp] a machine can delegate once and revoke through MCP", () =>
  withConnect(async (f) => {
    const agent = await joinAgent(f);
    const input = {
      allowedConversationIds: [f.channel],
      scopes: ["messages:read"],
    };
    const created = await callTool(
      f,
      agent.token,
      "connections_create_sandbox_token",
      input,
    );
    const token = field(created, "token");
    const credentialId = field(created, "credentialId");
    const listed = await callTool(
      f,
      agent.token,
      "connections_list_sandbox_tokens",
    );
    expect(JSON.stringify(listed).includes(token)).toBe(false);
    expect(listed.items).toMatchObject([{ credentialId, active: true }]);
    const tools = await listTools(f, token);
    expect(tools.has("connections_create_sandbox_token")).toBe(false);
    expect(tools.has("messages_send")).toBe(false);
    expect(await callTool(f, token, "whoami")).toMatchObject({
      sandbox: { allowedConversationIds: [f.channel] },
    });
    const refusal = await mcp(f, token, "tools/call", {
      name: "connections_create_sandbox_token",
      arguments: input,
    });
    expect(refusal.isError).toBe(true);
    expect(JSON.stringify(refusal).includes("FORBIDDEN")).toBe(true);
    expect(
      await callTool(f, agent.token, "connections_revoke_sandbox_token", {
        credentialId,
      }),
    ).toEqual({ credentialId });
    expect(
      await callTool(f, agent.token, "connections_list_sandbox_tokens"),
    ).toEqual({ items: [] });
  }));
