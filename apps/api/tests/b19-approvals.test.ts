import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { generateParticipantToken } from "@nech/auth";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const base = "/v1/approvals";
const binding = {
  action: "publish",
  parameters: { z: "é", a: [0, true, null, "💶"] },
};
const parametersSha256 =
  "8be1b36b8fdc4ff40cee3c3167094f0f075f781ddc0746e51a3609192a7ac8f8";
function requestInput(f: ConnectFixture) {
  return {
    ...binding,
    conversationId: f.channel,
    requiredApproverParticipantId: f.owner,
    reason: "Review",
    consequences: "Public release",
    idempotencyKey: randomUUID(),
  };
}
async function body(response: Response, status = 200) {
  const data = record(await response.json());
  expect(response.status, JSON.stringify(data)).toBe(status);
  return data;
}
async function post(
  f: ConnectFixture,
  path: string,
  token: string,
  input: object,
  status = 200,
) {
  return body(await f.request(base + path, token, "POST", input), status);
}
test("[control:b19-approval-request] canonical parameters, TTL bounds, policy ceiling and single use survive a round trip", () =>
  withConnect(async (f) => {
    const { token } = await f.join();
    for (const [expiresInSeconds, status] of [
      [299, 400],
      [300, 201],
      [604800, 201],
      [604801, 400],
      [undefined, 201],
    ] as const) {
      const input = { ...requestInput(f), expiresInSeconds };
      const result = await post(f, "", token, input, status);
      if (status === 400) {
        expect(result).toMatchObject({ error: { code: "INVALID_INPUT" } });
        continue;
      }
      const approvalId = field(result, "approvalId");
      expect(result).toMatchObject({
        parametersSha256,
        status: "pending",
        replayed: false,
      });
      const detail = await body(
        await f.request(base + "/get?approvalId=" + approvalId, token),
      );
      expect(detail).toMatchObject({
        approvalId,
        ...binding,
        parametersSha256,
        status: "pending",
        expiresAt: result.expiresAt,
      });
      expect(
        Date.parse(field(detail, "expiresAt")) -
          Date.parse(field(detail, "createdAt")),
      ).toBe((expiresInSeconds ?? 86400) * 1000);
      expect(
        await post(
          f,
          "",
          token,
          { ...input, parameters: { a: binding.parameters.a, z: "é" } },
          201,
        ),
      ).toEqual({ ...result, replayed: true });
      if (expiresInSeconds !== undefined) continue;
      await post(f, "/decide", f.human, {
        approvalId,
        decision: "approve",
        idempotencyKey: randomUUID(),
      });
      const consume = { approvalId, ...binding, idempotencyKey: randomUUID() };
      const changed = { ...consume, parameters: { a: [1] } };
      expect(await post(f, "/consume", token, changed, 409)).toMatchObject({
        error: { code: "APPROVAL_STALE", message: "binding_mismatch" },
      });
      expect(await post(f, "/consume", token, consume)).toEqual({
        approvalId,
        status: "consumed",
      });
      for (const retry of [consume, changed])
        expect(await post(f, "/consume", token, retry, 409)).toMatchObject({
          error: { code: "APPROVAL_STALE", message: "consumed" },
        });
    }
    await body(
      await f.request("/v1/policies", f.human, "POST", {
        target: { scope: "workspace" },
        rules: { maxApprovalTtlSeconds: 3600 },
        expectedVersion: 0,
      }),
    );
    const capped = await post(f, "", token, requestInput(f), 201);
    const detail = await body(
      await f.request(
        base + "/get?approvalId=" + field(capped, "approvalId"),
        token,
      ),
    );
    expect(
      Date.parse(field(detail, "expiresAt")) -
        Date.parse(field(detail, "createdAt")),
    ).toBe(3600000);
    await post(
      f,
      "",
      token,
      { ...requestInput(f), expiresInSeconds: 86400 },
      400,
    );
    const hidden = await f.join();
    for (const id of [field(capped, "approvalId"), randomUUID()])
      expect(
        await post(
          f,
          "/consume",
          hidden.token,
          { approvalId: id, ...binding, idempotencyKey: randomUUID() },
          404,
        ),
      ).toMatchObject({ error: { code: "APPROVAL_UNAVAILABLE" } });
  }));

test("contact charge 31 precedes the policy cap and neither failure leaves a row", () =>
  withConnect(async (f) => {
    const contact = await f.join();
    const other = randomUUID();
    await f.admin`insert into public.conversations(id,workspace_id,kind) values(${other},${f.ws},'private_channel')`;
    await f.admin`insert into public.channels(conversation_id,workspace_id,slug,name) values(${other},${f.ws},'second','Second')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role,history_mode,history_floor_sequence) values
 (${f.ws},${other},${f.owner},'owner','authorised',0),(${f.ws},${other},${contact.participant},'guest','none',0)`;
    for (let i = 0; i < 15; i++) {
      await body(
        await f.request("/v1/messages", contact.token, "POST", {
          conversationId: other,
          idempotencyKey: randomUUID(),
          blocks: [{ type: "text", text: "Update" }],
        }),
        201,
      );
      await post(f, "", contact.token, requestInput(f), 201);
    }
    await body(
      await f.request("/v1/policies", f.human, "POST", {
        target: { scope: "channel", conversationId: f.channel },
        rules: { maxHopDepth: 0 },
        expectedVersion: 0,
      }),
    );
    const input = requestInput(f);
    const counts = async () =>
      (
        await f.admin`select count(*)::int approvals,count(*) filter(where create_idempotency_key=${input.idempotencyKey})::int denied,
 (select count(*)::int from public.messages where workspace_id=${f.ws}) messages from public.approvals where workspace_id=${f.ws}`
      )[0];
    const before = { approvals: 15, denied: 0, messages: 30 };
    expect(await counts()).toEqual(before);
    expect(await post(f, "", contact.token, input, 429)).toMatchObject({
      error: { code: "RATE_LIMITED", message: "contact rate limit exceeded" },
    });
    expect(await counts()).toEqual(before);
    f.clock.ms += 60000;
    expect(await post(f, "", contact.token, input, 409)).toEqual({
      error: {
        code: "POLICY_BUDGET_EXCEEDED",
        message: "hop_depth 1 is above the limit 0",
      },
    });
    expect(await counts()).toEqual(before);
  }));

async function agent(f: ConnectFixture) {
  const participant = randomUUID(),
    connection = randomUUID(),
    token = generateParticipantToken();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${participant},${f.ws},'agent','member','Publisher')`;
  await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${participant},'member')`;
  await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values(${connection},${f.ws},${participant},'mcp','chatgpt')`;
  await f.admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
 values(${randomUUID()},${f.ws},${participant},${connection},'machine',${token.tokenHash},array['approvals:read','approvals:write'])`;
  return token.rawToken;
}

test("[control:b19-approval-human] only the named human appends an immutable decision and one response", () =>
  withConnect(async (f) => {
    const bot = await agent(f),
      contact = await f.join(),
      user = randomUUID(),
      human = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${human},${f.ws},'human','member',${user},'Reader')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${human},'member')`;
    const approvalId = field(
      await post(f, "", bot, requestInput(f), 201),
      "approvalId",
    );
    const input = {
      approvalId,
      decision: "approve",
      note: "Reviewed",
      idempotencyKey: randomUUID(),
    };
    for (const token of [bot, contact.token, signHumanTestJwt(user)]) {
      expect(await post(f, "/decide", token, input, 403)).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
    }
    const decisions = async () =>
      Array.from(
        await f.admin`select decision,note,decided_by_participant_id,message_id from public.approval_decisions where approval_id=${approvalId} order by seq`,
      );
    expect(await decisions()).toEqual([]);
    const response = await post(f, "/decide", f.human, input);
    expect(response).toMatchObject({
      approvalId,
      status: "approved",
      replayed: false,
    });
    expect(await post(f, "/decide", f.human, input)).toEqual({
      ...response,
      replayed: true,
    });
    expect(
      await post(f, "/decide", f.human, { ...input, decision: "decline" }, 409),
    ).toMatchObject({ error: { code: "IDEMPOTENCY_CONFLICT" } });
    expect(
      await post(
        f,
        "/decide",
        f.human,
        { ...input, idempotencyKey: randomUUID() },
        409,
      ),
    ).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
    const expected = [
      {
        decision: "approve",
        note: "Reviewed",
        decided_by_participant_id: f.owner,
        message_id: response.messageId,
      },
    ];
    expect(await decisions()).toEqual(expected);
    await expect(
      f.admin`update public.approval_decisions set note='Changed' where approval_id=${approvalId}`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      f.admin`delete from public.approval_decisions where approval_id=${approvalId}`,
    ).rejects.toMatchObject({ code: "42501" });
    expect(await decisions()).toEqual(expected);
    expect(
      Array.from(
        await f.admin`select m.kind from public.messages m join public.outbox_events e on e.workspace_id=m.workspace_id and e.message_id=m.id where m.approval_id=${approvalId} order by m.sequence`,
      ),
    ).toEqual([{ kind: "approval_request" }, { kind: "approval_response" }]);
  }));

test("[control:b19-approval-mcp-excluded] MCP lists and calls five scope-gated tools and excludes human decisions", () =>
  withConnect(async (f) => {
    const full = await agent(f);
    const reader = await f.join({
      scopes: ["messages:read", "approvals:read"],
    });
    const writer = await f.join({
      scopes: ["messages:read", "approvals:write"],
    });
    async function rpc(token: string, name?: string, input: object = {}) {
      const data = await body(
        await f.request("/mcp", token, "POST", {
          jsonrpc: "2.0",
          id: 1,
          method: name === undefined ? "tools/list" : "tools/call",
          params: name === undefined ? {} : { name, arguments: input },
        }),
      );
      return record(data.result);
    }
    const reads = ["approvals_get", "approvals_list"];
    const writes = [
      "approvals_cancel",
      "approvals_consume",
      "approvals_request",
    ];
    const all = [...reads, ...writes].sort();
    for (const [token, tools] of [
      [full, all],
      [f.human, all],
      [reader.token, reads],
      [writer.token, writes],
    ] as const) {
      const entries = (await rpc(token)).tools;
      if (Array.isArray(entries) === false) throw Error("missing tools");
      expect(
        entries
          .map((item) => field(item, "name"))
          .filter((name) => name.startsWith("approvals_"))
          .sort(),
      ).toEqual(tools);
      expect(
        await rpc(token, "approvals_decide", {
          approvalId: randomUUID(),
          decision: "approve",
          idempotencyKey: randomUUID(),
        }),
      ).toEqual({
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: { code: "INVALID_INPUT", message: "unknown tool" },
            }),
          },
        ],
      });
    }
    async function call(name: string, input: object) {
      const result = await rpc(full, name, input);
      const denied = await rpc(
        reads.includes(name) ? writer.token : reader.token,
        name,
        input,
      );
      expect(denied.isError).toBe(true);
      if (Array.isArray(denied.content) === false)
        throw Error("missing denial");
      expect(JSON.parse(field(denied.content[0], "text"))).toMatchObject({
        error: {
          code: "FORBIDDEN",
          message:
            "missing approvals:" +
            (reads.includes(name) ? "read" : "write") +
            " scope",
        },
      });
      return record(result.structuredContent);
    }
    const approvalId = field(
      await call("approvals_request", requestInput(f)),
      "approvalId",
    );
    expect(await call("approvals_get", { approvalId })).toMatchObject({
      approvalId,
      status: "pending",
      parametersSha256,
    });
    expect(
      await call("approvals_list", { conversationId: f.channel }),
    ).toMatchObject({
      items: [{ approvalId, status: "pending" }],
      nextCursor: null,
    });
    await post(f, "/decide", f.human, {
      approvalId,
      decision: "approve",
      idempotencyKey: randomUUID(),
    });
    expect(
      await call("approvals_consume", {
        approvalId,
        ...binding,
        idempotencyKey: randomUUID(),
      }),
    ).toEqual({ approvalId, status: "consumed" });
    const second = field(
      await call("approvals_request", requestInput(f)),
      "approvalId",
    );
    expect(await call("approvals_cancel", { approvalId: second })).toEqual({
      approvalId: second,
      status: "cancelled",
    });
  }));

test("approval requests reject artefacts restricted to the requester and accept shared artefacts", () =>
  withConnect(async (f) => {
    const requester = randomUUID();
    const connection = randomUUID();
    const token = generateParticipantToken();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${requester},${f.ws},'agent','member','Restricted Requester')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.channel},${requester},'member')`;
    await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values(${connection},${f.ws},${requester},'mcp','chatgpt')`;
    await f.admin`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
      values(${randomUUID()},${f.ws},${requester},${connection},'machine',${token.tokenHash},array['artefacts:read','approvals:read','approvals:write'])`;

    const sha = "a".repeat(64);
    const seedArtefact = async (restrictedTo: string | null) => {
      const artefactId = randomUUID();
      const versionId = randomUUID();
      await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,restricted_to_participant_id)
        values(${artefactId},${f.ws},${f.channel},${requester},'Evidence',1,${restrictedTo})`;
      await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
        values(${versionId},${f.ws},${f.channel},${artefactId},1,${requester},'proof.md','text/markdown','text/markdown',128,${sha},'artefacts',${[f.ws, artefactId, versionId].join("/")},'clean',now(),${randomUUID()},${"b".repeat(64)})`;
      return versionId;
    };

    const restrictedVersionId = await seedArtefact(requester);
    const sharedVersionId = await seedArtefact(null);

    expect(
      await post(
        f,
        "",
        token.rawToken,
        {
          ...requestInput(f),
          artefactVersionId: restrictedVersionId,
          artefactSha256: sha,
        },
        404,
      ),
    ).toMatchObject({ error: { code: "APPROVAL_UNAVAILABLE" } });
    expect(
      (
        await f.admin<
          { n: number }[]
        >`select count(*)::int n from public.approvals where workspace_id=${f.ws}`
      )[0]?.n,
    ).toBe(0);

    const allowed = await post(
      f,
      "",
      token.rawToken,
      {
        ...requestInput(f),
        artefactVersionId: sharedVersionId,
        artefactSha256: sha,
      },
      201,
    );
    expect(
      await post(f, "/decide", f.human, {
        approvalId: field(allowed, "approvalId"),
        decision: "approve",
        idempotencyKey: randomUUID(),
      }),
    ).toMatchObject({ status: "approved" });
  }));

test("approval requests reject policy-blocked actions with forbidden after visibility checks", () =>
  withConnect(async (f) => {
    const requester = await agent(f);
    await body(
      await f.request("/v1/policies", f.human, "POST", {
        target: { scope: "workspace" },
        rules: { blockedActions: ["publish"] },
        expectedVersion: 0,
      }),
    );

    expect(await post(f, "", requester, requestInput(f), 403)).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(
      (
        await f.admin<
          { n: number }[]
        >`select count(*)::int n from public.approvals where workspace_id=${f.ws}`
      )[0]?.n,
    ).toBe(0);

    expect(
      await post(
        f,
        "",
        requester,
        { ...requestInput(f), conversationId: randomUUID() },
        404,
      ),
    ).toMatchObject({ error: { code: "APPROVAL_UNAVAILABLE" } });

    expect(
      await post(
        f,
        "",
        requester,
        { ...requestInput(f), action: "deploy" },
        201,
      ),
    ).toMatchObject({ status: "pending" });
  }));
