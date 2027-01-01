import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { hashBearerToken } from "@nech/auth";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const HASH = "c".repeat(64);

async function addAi(f: ConnectFixture) {
  const [id, connection] = [randomUUID(), randomUUID()];
  const token = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', 'Claude', ${f.owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'claude')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${f.channel}, ${id}, 'member')`;
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, ${["messages:read", "messages:send", "artefacts:read", "artefacts:write", "approvals:read", "approvals:write"]})`;
  return { id, token };
}

async function addVersion(
  f: ConnectFixture,
  by: string,
  artefact: string,
  number: number,
  filename: string,
  sha256: string,
) {
  const version = randomUUID();
  await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    values (${version}, ${f.ws}, ${f.channel}, ${artefact}, ${number}, ${by}, ${filename}, 'text/csv', 'text/csv', 128, ${sha256}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
  await f.admin`update public.artefacts set latest_version_number = ${number} where id = ${artefact}`;
  return version;
}

const call = async (
  f: ConnectFixture,
  token: string | undefined,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
) => {
  const response = await f.request(
    path,
    token,
    method,
    body === undefined ? undefined : { idempotencyKey: randomUUID(), ...body },
  );
  return { status: response.status, body: record(await response.json()) };
};

test("[control:guest-file-doors] with the ID from an approval, a guest reaches a version of an AI only after a message has it", () =>
  withConnect(async (f) => {
    const claude = await addAi(f);
    const guest = await f.join({ historyMode: "authorised" });
    const artefact = randomUUID();
    await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number)
      values (${artefact}, ${f.ws}, ${f.channel}, ${claude.id}, 'The offer', 1)`;
    const first = await addVersion(
      f,
      claude.id,
      artefact,
      1,
      "offer.csv",
      "a".repeat(64),
    );
    const sendAs = (token: string | undefined, versionId: string) =>
      call(f, token, "POST", "/v1/messages", {
        conversationId: f.channel,
        blocks: [{ type: "text", text: "The offer" }],
        artefactVersionIds: [versionId],
      });
    expect((await sendAs(undefined, first)).status).toBe(201);
    const second = await addVersion(
      f,
      claude.id,
      artefact,
      2,
      "offer-80.csv",
      HASH,
    );
    const approval = {
      conversationId: f.channel,
      requiredApproverParticipantId: f.owner,
      action: "publish",
      parameters: {},
      reason: "Publish",
      consequences: "Everybody sees it",
      artefactVersionId: second,
      artefactSha256: HASH,
    };
    expect(
      (await call(f, claude.token, "POST", "/v1/approvals", approval)).status,
    ).toBe(201);

    const approvals = async (token?: string) =>
      (await call(f, token, "GET", `/v1/approvals?conversationId=${f.channel}`))
        .body.items;
    const named = [{ artefactVersionId: second, artefactSha256: HASH }];
    expect(await approvals()).toMatchObject(named);
    expect(await approvals(guest.token)).toMatchObject([
      { artefactVersionId: null, artefactSha256: null },
    ]);

    const doors = async (versionId: string, number: number) => {
      const asked = await call(f, undefined, "POST", "/v1/knowledge/requests", {
        conversationId: f.channel,
        recipientParticipantId: guest.participant,
        question: "Where is the offer?",
        purpose: "Read it",
      });
      return {
        view: await call(
          f,
          guest.token,
          "GET",
          `/v1/artefacts/view?artefactId=${artefact}&versionNumber=${number}`,
        ),
        message: await sendAs(guest.token, versionId),
        handoff: await call(f, guest.token, "POST", "/v1/handoffs", {
          conversationId: f.channel,
          recipientParticipantId: f.owner,
          title: "The offer",
          objective: "Read it",
          summary: "It is new",
          expectedResult: "An answer",
          items: [
            {
              itemKind: "artefact_version",
              sourceConversationId: f.channel,
              artefactId: artefact,
              artefactVersionId: versionId,
            },
          ],
        }),
        answer: await call(
          f,
          guest.token,
          "POST",
          "/v1/knowledge/requests/answer",
          {
            knowledgeRequestId: field(asked.body.request, "id"),
            outcome: "answered",
            answer: "It is here.",
            sources: [
              { kind: "artefact_version", artefactVersionId: versionId },
            ],
          },
        ),
        approval: await call(f, guest.token, "POST", "/v1/approvals", {
          ...approval,
          artefactVersionId: versionId,
        }),
      };
    };

    const hidden = await doors(second, 2);
    expect(hidden).toEqual(await doors(randomUUID(), 3));
    expect(Object.values(hidden).map(({ status }) => status)).not.toContain(
      201,
    );
    expect(JSON.stringify(hidden)).not.toMatch(/offer-80|cccc/);

    expect((await sendAs(undefined, second)).status).toBe(201);
    expect(await approvals(guest.token)).toMatchObject(named);
    const { view: _, ...open } = await doors(second, 2);
    expect(Object.values(open).map(({ status }) => status)).toEqual([
      201, 201, 201, 201,
    ]);
  }));
