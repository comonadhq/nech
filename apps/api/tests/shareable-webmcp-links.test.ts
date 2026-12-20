import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import { isRecord } from "@nech/runtime";
import { field, record, withConnect } from "./b17-connect-routes.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";

async function mcpCall(
  request: (
    path: string,
    token?: string,
    method?: string,
    body?: unknown,
  ) => Promise<Response> | Response,
  token: string,
  method: string,
  params: Readonly<Record<string, unknown>>,
) {
  const res = await request("/mcp", token, "POST", {
    jsonrpc: "2.0",
    id: 1,
    method,
    params,
  });
  const body = record(await res.json());
  return { res, body };
}

function readToolPayload(body: Readonly<Record<string, unknown>>) {
  const result = record(body.result);
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  const content = result.content;
  if (!Array.isArray(content) || !isRecord(content[0])) {
    throw new Error("missing MCP tool content");
  }
  const text = field(content[0], "text");
  return record(JSON.parse(text));
}

function readToolErrorCode(body: Readonly<Record<string, unknown>>): string {
  const result = record(body.result);
  expect(result.isError).toBe(true);
  const content = result.content;
  if (!Array.isArray(content) || !isRecord(content[0])) {
    throw new Error("missing MCP tool error content");
  }
  const payload = record(JSON.parse(field(content[0], "text")));
  return field(payload.error, "code");
}

test("[control:sl-api-mcp-doors] MCP share-link tools, secretResponse projection, thread_only manifest/redeem, and channel-owner contact revoke", () =>
  withConnect(async (f) => {
    const openapi = record(await (await f.request("/openapi.json")).json());
    const paths = record(openapi.paths);
    const invCreateOp = record(record(paths["/v1/invitations"]).post);
    expect(invCreateOp["x-nech-secret-response"]).toBe(true);
    expect(invCreateOp["x-nech-mcp-tool"]).toBe("create_share_link");
    expect(invCreateOp["x-nech-scope"]).toBe("invitations:write");

    const invListOp = record(record(paths["/v1/invitations"]).get);
    expect(invListOp["x-nech-mcp-tool"]).toBe("list_share_links");
    const invRevokeOp = record(record(paths["/v1/invitations"]).delete);
    expect(invRevokeOp["x-nech-mcp-tool"]).toBe("revoke_share_link");

    const contactsRevokeOp = record(record(paths["/v1/contacts"]).delete);
    expect(contactsRevokeOp["x-nech-access"]).toBe("human");

    const memberUser = randomUUID();
    const memberPart = randomUUID();
    const memberChannel = randomUUID();
    const foreignChannel = randomUUID();
    const memberJwt = signHumanTestJwt(memberUser);
    await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${memberPart}::uuid, ${f.ws}::uuid, 'human', 'member', ${memberUser}::uuid, 'Channel Owner')`;
    await f.admin`insert into public.conversations (id, workspace_id, kind) values
      (${memberChannel}::uuid, ${f.ws}::uuid, 'private_channel'),
      (${foreignChannel}::uuid, ${f.ws}::uuid, 'private_channel')`;
    await f.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${memberChannel}::uuid, ${f.ws}::uuid, ${"ch-" + memberChannel.slice(0, 8)}, 'Member Room'),
      (${foreignChannel}::uuid, ${f.ws}::uuid, ${"ch-" + foreignChannel.slice(0, 8)}, 'Owner Room')`;
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${f.ws}::uuid, ${memberChannel}::uuid, ${memberPart}::uuid, 'owner'),
      (${f.ws}::uuid, ${foreignChannel}::uuid, ${f.owner}::uuid, 'owner')`;

    const agentPart = randomUUID();
    const agentConn = randomUUID();
    const agentToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
    const defaultAgentPart = randomUUID();
    const defaultAgentConn = randomUUID();
    const defaultAgentToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
    const servicePart = randomUUID();
    const serviceConn = randomUUID();
    const serviceToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;

    await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values
      (${agentPart}::uuid, ${f.ws}::uuid, 'agent', 'member', 'Share Bot', ${memberPart}::uuid),
      (${defaultAgentPart}::uuid, ${f.ws}::uuid, 'agent', 'member', 'Basic Bot', ${memberPart}::uuid),
      (${servicePart}::uuid, ${f.ws}::uuid, 'service', 'member', 'Svc Bot', ${f.owner}::uuid)`;
    await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${agentConn}::uuid, ${f.ws}::uuid, ${agentPart}::uuid, 'mcp', 'claude'),
      (${defaultAgentConn}::uuid, ${f.ws}::uuid, ${defaultAgentPart}::uuid, 'mcp', 'claude'),
      (${serviceConn}::uuid, ${f.ws}::uuid, ${servicePart}::uuid, 'mcp', 'custom')`;
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${f.ws}::uuid, ${memberChannel}::uuid, ${agentPart}::uuid, 'member'),
      (${f.ws}::uuid, ${memberChannel}::uuid, ${defaultAgentPart}::uuid, 'member'),
      (${f.ws}::uuid, ${foreignChannel}::uuid, ${servicePart}::uuid, 'member')`;
    await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${f.ws}::uuid, ${agentPart}::uuid, ${agentConn}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:read','messages:send','invitations:write']),
      (${f.ws}::uuid, ${defaultAgentPart}::uuid, ${defaultAgentConn}::uuid, 'machine', ${hashBearerToken(defaultAgentToken)}, array['messages:read','messages:send']),
      (${f.ws}::uuid, ${servicePart}::uuid, ${serviceConn}::uuid, 'machine', ${hashBearerToken(serviceToken)}, array['messages:read','messages:send','invitations:write'])`;

    const agentToolsRes = await mcpCall(
      f.request,
      agentToken,
      "tools/list",
      {},
    );
    const agentToolNames = record(agentToolsRes.body.result).tools;
    if (!Array.isArray(agentToolNames)) throw new Error("expected tools");
    const optInNames = agentToolNames.map((tool) => field(tool, "name"));
    expect(optInNames).toEqual(
      expect.arrayContaining([
        "create_share_link",
        "list_share_links",
        "revoke_share_link",
      ]),
    );
    const createTool = agentToolNames.find(
      (tool) => field(tool, "name") === "create_share_link",
    );
    const createToolInputProps = record(
      record(record(createTool).inputSchema).properties,
    );
    expect(record(createToolInputProps.accessMode)).toEqual({
      type: "string",
      enum: ["web_view"],
    });
    expect(record(createToolInputProps.expiresInSeconds)).toEqual({
      type: "integer",
      minimum: 3600,
      maximum: 604800,
    });
    expect(record(createToolInputProps.credentialTtlSeconds)).toEqual({
      type: "integer",
      minimum: 3600,
      maximum: 604800,
    });

    const basicToolsRes = await mcpCall(
      f.request,
      defaultAgentToken,
      "tools/list",
      {},
    );
    const basicTools = record(basicToolsRes.body.result).tools;
    if (!Array.isArray(basicTools)) throw new Error("expected basic tools");
    const basicNames = basicTools.map((tool) => field(tool, "name"));
    expect(basicNames).not.toContain("create_share_link");

    const basicDenied = await mcpCall(
      f.request,
      defaultAgentToken,
      "tools/call",
      {
        name: "create_share_link",
        arguments: {
          conversationId: memberChannel,
          accessMode: "web_view",
          historyMode: "none",
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
        },
      },
    );
    expect(readToolErrorCode(basicDenied.body)).toBe("FORBIDDEN");

    const serviceDenied = await mcpCall(f.request, serviceToken, "tools/call", {
      name: "create_share_link",
      arguments: {
        conversationId: foreignChannel,
        accessMode: "web_view",
        historyMode: "none",
        requireApproval: true,
        credentialTtlSeconds: 7200,
        expiresInSeconds: 7200,
      },
    });
    expect(readToolErrorCode(serviceDenied.body)).toBe("FORBIDDEN");

    const humanRestCreate = await f.request(
      "/v1/invitations",
      memberJwt,
      "POST",
      {
        conversationId: memberChannel,
        accessMode: "web_view",
        historyMode: "none",
        requireApproval: true,
        credentialTtlSeconds: 7200,
        expiresInSeconds: 7200,
      },
    );
    expect(humanRestCreate.status).toBe(201);
    expect(humanRestCreate.headers.get("cache-control")).toBe("no-store");
    expect(humanRestCreate.headers.get("referrer-policy")).toBe("no-referrer");
    const humanInvId = field(
      record(await humanRestCreate.json()).invitation,
      "id",
    );

    const mcpCreated = await mcpCall(f.request, agentToken, "tools/call", {
      name: "create_share_link",
      arguments: {
        conversationId: memberChannel,
        accessMode: "web_view",
        historyMode: "thread_only",
        topic: "Partner integration thread",
        scopes: ["messages:read", "messages:send"],
        requireApproval: true,
        credentialTtlSeconds: 7200,
        expiresInSeconds: 7200,
        note: "Shared with partner",
      },
    });
    expect(mcpCreated.res.headers.get("cache-control")).toBe("no-store");
    const createdData = readToolPayload(mcpCreated.body);
    const shareToken = field(createdData, "token");
    const createdInv = record(createdData.invitation);
    const shareInvId = field(createdInv, "id");
    const pinnedRootId = field(createdInv, "pinnedThreadRootId");
    expect(createdInv.accessMode).toBe("web_view");
    expect(createdInv.historyMode).toBe("thread_only");
    expect(createdInv.requireApproval).toBe(true);
    expect(createdInv.createdByParticipantId).toBe(agentPart);
    expect(createdInv.authorizedByParticipantId).toBe(memberPart);
    expect(typeof createdInv.hardExpiresAt).toBe("string");

    const mcpListed = await mcpCall(f.request, agentToken, "tools/call", {
      name: "list_share_links",
      arguments: { conversationId: memberChannel },
    });
    const listedData = readToolPayload(mcpListed.body);
    const invitations = listedData.invitations;
    if (!Array.isArray(invitations)) throw new Error("expected invitations");
    expect(invitations.map((row) => field(row, "id"))).toEqual([shareInvId]);

    const denyRevokeHuman = await mcpCall(f.request, agentToken, "tools/call", {
      name: "revoke_share_link",
      arguments: { invitationId: humanInvId },
    });
    expect(readToolErrorCode(denyRevokeHuman.body)).toBe("INVITE_UNAVAILABLE");

    const manifestRes = await f.app.request(
      `/v1/connect/${shareToken}/manifest`,
    );
    expect(manifestRes.status).toBe(200);
    const manifest = record(await manifestRes.json());
    expect(manifest).toMatchObject({
      accessMode: "web_view",
      pinnedThreadRootId: pinnedRootId,
      grant: {
        scopes: ["messages:read", "messages:send"],
        historyMode: "thread_only",
      },
      requiresApproval: true,
    });
    expect(typeof manifest.hardExpiresAt).toBe("string");

    const redeemRes = await f.app.request(`/v1/connect/${shareToken}/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: randomUUID(),
        displayName: "Partner Guest",
        externalIdentifier: "partner@example.test",
      }),
    });
    expect(redeemRes.status).toBe(201);
    const redeemed = record(await redeemRes.json());
    const guestContact = record(redeemed.contact);
    const guestContactId = field(guestContact, "id");
    const guestToken = field(redeemed.credential, "token");
    expect(guestContact.accessMode).toBe("web_view");
    expect(guestContact.pinnedThreadRootId).toBe(pinnedRootId);
    expect(typeof guestContact.hardExpiresAt).toBe("string");

    const approveRes = await f.request(
      "/v1/contacts/approve",
      memberJwt,
      "POST",
      { contactId: guestContactId },
    );
    expect(approveRes.status).toBe(200);

    const threadRes = await f.request(
      `/v1/messages/thread?conversationId=${memberChannel}&threadRootMessageId=${pinnedRootId}`,
      guestToken,
    );
    expect(threadRes.status).toBe(200);
    const threadBody = record(await threadRes.json());
    expect(field(threadBody.root, "id")).toBe(pinnedRootId);
    const replies = threadBody.replies;
    if (!Array.isArray(replies)) throw new Error("expected replies");
    expect(replies.length).toBeGreaterThanOrEqual(1);

    const blockDenied = await f.request(
      "/v1/contacts/block",
      memberJwt,
      "POST",
      { contactId: guestContactId, reason: "not admin" },
    );
    expect(blockDenied.status).toBe(403);

    const foreignInvRes = await f.request("/v1/invitations", f.human, "POST", {
      conversationId: foreignChannel,
      accessMode: "web_view",
      historyMode: "none",
      requireApproval: false,
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
    });
    const foreignShareToken = field(await foreignInvRes.json(), "token");
    const foreignRedeem = record(
      await (
        await f.app.request(`/v1/connect/${foreignShareToken}/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: randomUUID(),
            displayName: "Foreign Guest",
            externalIdentifier: "foreign@example.test",
          }),
        })
      ).json(),
    );
    const foreignContactId = field(foreignRedeem.contact, "id");

    const revokeForeignDenied = await f.request(
      `/v1/contacts?contactId=${foreignContactId}&reason=unauthorized`,
      memberJwt,
      "DELETE",
    );
    expect(revokeForeignDenied.status).toBe(403);

    const revokeOwnedOk = await f.request(
      `/v1/contacts?contactId=${guestContactId}&reason=complete`,
      memberJwt,
      "DELETE",
    );
    expect(revokeOwnedOk.status).toBe(200);
    expect(record(await revokeOwnedOk.json())).toMatchObject({
      contact: { id: guestContactId, status: "revoked" },
    });

    const mcpCreated2 = await mcpCall(f.request, agentToken, "tools/call", {
      name: "create_share_link",
      arguments: {
        conversationId: memberChannel,
        accessMode: "web_view",
        historyMode: "none",
        requireApproval: true,
        credentialTtlSeconds: 7200,
        expiresInSeconds: 7200,
      },
    });
    const invId2 = field(
      record(readToolPayload(mcpCreated2.body).invitation),
      "id",
    );
    const mcpRevoked = await mcpCall(f.request, agentToken, "tools/call", {
      name: "revoke_share_link",
      arguments: { invitationId: invId2 },
    });
    expect(readToolPayload(mcpRevoked.body)).toEqual({ status: "revoked" });

    const humanMcpDefault = await mcpCall(f.request, memberJwt, "tools/call", {
      name: "create_share_link",
      arguments: {
        conversationId: memberChannel,
        historyMode: "none",
      },
    });
    const humanMcpInv = record(
      readToolPayload(humanMcpDefault.body).invitation,
    );
    expect(humanMcpInv.accessMode).toBe("web_view");
    expect(humanMcpInv.hardExpiresAt).toBe(humanMcpInv.expiresAt);

    const humanMcpRejectApi = await mcpCall(
      f.request,
      memberJwt,
      "tools/call",
      {
        name: "create_share_link",
        arguments: {
          conversationId: memberChannel,
          accessMode: "api",
        },
      },
    );
    expect(readToolErrorCode(humanMcpRejectApi.body)).toBe("INVALID_INPUT");

    const humanRestDefaultApi = await f.request(
      "/v1/invitations",
      memberJwt,
      "POST",
      { conversationId: memberChannel },
    );
    expect(humanRestDefaultApi.status).toBe(201);
    const restApiInv = record(
      record(await humanRestDefaultApi.json()).invitation,
    );
    expect(restApiInv.accessMode).toBe("api");
    expect(restApiInv.hardExpiresAt).toBeNull();

    const mismatchedExpiryRes = await f.request(
      "/v1/invitations",
      memberJwt,
      "POST",
      {
        conversationId: memberChannel,
        accessMode: "web_view",
        credentialTtlSeconds: 7200,
        expiresInSeconds: 3600,
      },
    );
    expect(mismatchedExpiryRes.status).toBe(400);
  }));
