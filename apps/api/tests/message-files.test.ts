import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { hashBearerToken } from "@nech/auth";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import {
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";

async function addPerson(f: ConnectFixture) {
  const id = randomUUID();
  const user = randomUUID();
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${f.ws}, 'human', 'member', ${user}, 'Bob')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${f.channel}, ${id}, 'member')`;
  return { id, token: signHumanTestJwt(user) };
}

export async function addAi(f: ConnectFixture) {
  const id = randomUUID();
  const connection = randomUUID();
  const token = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  await f.admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${id}, ${f.ws}, 'agent', 'member', 'Claude', ${f.owner})`;
  await f.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${f.ws}, ${id}, 'mcp', 'claude')`;
  await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${f.ws}, ${f.channel}, ${id}, 'member')`;
  await f.admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values (${f.ws}, ${id}, ${connection}, 'machine', ${hashBearerToken(token)}, ${["messages:read", "messages:send", "artefacts:read", "artefacts:write"]})`;
  return { id, token };
}

async function storeFile(f: ConnectFixture, by: string, filename: string) {
  const [artefact, version] = [randomUUID(), randomUUID()];
  await f.admin`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number)
    values (${artefact}, ${f.ws}, ${f.channel}, ${by}, ${filename}, 1)`;
  await f.admin`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    values (${version}, ${f.ws}, ${f.channel}, ${artefact}, 1, ${by}, ${filename}, 'image/png', 'image/png', 128, ${"a".repeat(64)}, 'artefacts', ${[f.ws, artefact, version].join("/")}, 'clean', now(), ${randomUUID()}, ${"b".repeat(64)})`;
  return { artefact, version };
}

const read = async (response: Response) => ({
  status: response.status,
  body: record(await response.json()),
});

const send = (
  f: ConnectFixture,
  token: string,
  body: Record<string, unknown>,
) =>
  Promise.resolve(
    f.request("/v1/messages", token, "POST", {
      conversationId: f.channel,
      idempotencyKey: randomUUID(),
      ...body,
    }),
  ).then(read);

async function sent(...args: Parameters<typeof send>): Promise<string> {
  const { status, body } = await send(...args);
  expect(status).toBe(201);
  if (typeof body.id !== "string") throw new Error("no message");
  return body.id;
}

const place = (f: ConnectFixture, messageId: string, more = "") =>
  `conversationId=${f.channel}&messageId=${messageId}${more}`;

const remove = (
  f: ConnectFixture,
  token: string,
  messageId: string,
  more = "",
) =>
  Promise.resolve(
    f.request(`/v1/messages?${place(f, messageId, more)}`, token, "DELETE"),
  ).then(read);

const preview = (f: ConnectFixture, token: string, messageId: string) =>
  Promise.resolve(
    f.request(`/v1/messages/deletion?${place(f, messageId)}`, token),
  ).then(read);

test("[control:message-files-rest] a send needs a text or a file, and the deletion takes the file only when somebody says so", () =>
  withConnect(async (f) => {
    const bob = await addPerson(f);
    const photo = await storeFile(f, bob.id, "photo.png");
    const hers = await storeFile(f, f.owner, "hers.png");

    for (const nothing of [
      { blocks: [] },
      { blocks: [], artefactVersionIds: [] },
    ])
      expect(await send(f, bob.token, nothing)).toEqual({
        status: 400,
        body: {
          error: {
            code: "INVALID_INPUT",
            message: "invalid request payload",
          },
        },
      });
    const files = {
      blocks: [],
      artefactVersionIds: [photo.version, hers.version],
    };

    const first = await sent(f, bob.token, files);
    const kept = await remove(f, bob.token, first);
    expect(kept.status).toBe(200);
    expect(kept.body.files).toEqual([
      { artefactId: photo.artefact, filename: "photo.png", result: "kept" },
      {
        artefactId: hers.artefact,
        filename: "hers.png",
        result: "other_person",
      },
    ]);

    const second = await sent(f, bob.token, files);
    expect(await preview(f, bob.token, second)).toEqual({
      status: 200,
      body: {
        files: [
          {
            artefactId: photo.artefact,
            filename: "photo.png",
            staysBecause: null,
            uploadedByParticipantId: null,
          },
          {
            artefactId: hers.artefact,
            filename: "hers.png",
            staysBecause: "other_person",
            uploadedByParticipantId: f.owner,
          },
        ],
      },
    });
    const gone = await remove(f, bob.token, second, "&deleteFiles=true");
    expect(gone.body.files).toEqual([
      { artefactId: photo.artefact, filename: "photo.png", result: "gone" },
      {
        artefactId: hers.artefact,
        filename: "hers.png",
        result: "other_person",
      },
    ]);
    const again = await remove(f, bob.token, second, "&deleteFiles=true");
    expect([again.body.alreadyDeleted, "files" in again.body]).toEqual([
      true,
      false,
    ]);

    const plain = await sent(f, bob.token, {
      blocks: [{ type: "text", text: "Hi" }],
    });
    expect(await remove(f, bob.token, plain, "&deleteFiles=true")).toEqual({
      status: 200,
      body: {
        id: plain,
        conversationId: f.channel,
        sequence: "3",
        deletedAt: expect.any(String),
        deletedByParticipantId: bob.id,
        alreadyDeleted: false,
      },
    });
    expect((await remove(f, bob.token, plain, "&deleteFiles=yes")).status).toBe(
      400,
    );
  }));

test("[control:message-deletion-door] only a person reads what happens to the files of a message", () =>
  withConnect(async (f) => {
    const bob = await addPerson(f);
    const claude = await addAi(f);
    const photo = await storeFile(f, f.owner, "photo.png");
    const message = await sent(f, f.human, {
      blocks: [],
      artefactVersionIds: [photo.version],
    });
    expect((await preview(f, f.human, message)).status).toBe(200);
    expect(await preview(f, bob.token, message)).toEqual({
      status: 200,
      body: {
        files: [
          {
            artefactId: photo.artefact,
            filename: "photo.png",
            staysBecause: "other_person",
            uploadedByParticipantId: f.owner,
          },
        ],
      },
    });
    expect(await preview(f, claude.token, message)).toEqual({
      status: 403,
      body: {
        error: {
          code: "FORBIDDEN",
          message: "human participant session required",
        },
      },
    });
    const guest = await f.join();
    expect((await preview(f, guest.token, message)).status).toBe(403);
    expect(await preview(f, f.human, randomUUID())).toEqual({
      status: 200,
      body: { files: [] },
    });
    expect((await preview(f, f.human, "no-id")).status).toBe(400);
  }));

test("[control:message-files-named] a deletion takes only the files that artefactIds names", () =>
  withConnect(async (f) => {
    const bob = await addPerson(f);
    const names = ["a.png", "b.png", "c.png"];
    const files = await Promise.all(
      names.map((name) => storeFile(f, bob.id, name)),
    );
    const message = await sent(f, bob.token, {
      blocks: [],
      artefactVersionIds: files.map(({ version }) => version),
    });
    const [a, b] = files.map(({ artefact }) => artefact);
    const bad = await remove(
      f,
      bob.token,
      message,
      `&deleteFiles=true&artefactIds=${a},no-id`,
    );
    expect(bad.status).toBe(400);
    const { body } = await remove(
      f,
      bob.token,
      message,
      `&deleteFiles=true&artefactIds=${a},${b}`,
    );
    expect(body.files).toEqual(
      files.map(({ artefact }, index) => ({
        artefactId: artefact,
        filename: names[index],
        result: index < 2 ? "gone" : "kept",
      })),
    );
  }));

test("[control:message-files-tools] an AI sends only a file, reads its fate after the deletion, and reads both rules in its tools", () =>
  withConnect(async (f) => {
    const claude = await addAi(f);
    const file = await storeFile(f, claude.id, "offer.pdf");
    const call = async (method: string, params: Record<string, unknown>) =>
      record(
        record(
          await (
            await f.request("/mcp", claude.token, "POST", rpc(method, params))
          ).json(),
        ).result,
      );
    const use = async (name: string, args: Record<string, unknown>) =>
      call("tools/call", { name, arguments: args });
    const posted = record(
      (
        await use("messages_send", {
          conversationId: f.channel,
          idempotencyKey: randomUUID(),
          blocks: [],
          artefactVersionIds: [file.version],
        })
      ).structuredContent,
    );
    const removed = record(
      (
        await use("messages_delete", {
          conversationId: f.channel,
          messageId: posted.id,
          deleteFiles: true,
        })
      ).structuredContent,
    );
    expect(removed.files).toEqual([
      { artefactId: file.artefact, filename: "offer.pdf", result: "gone" },
    ]);

    const { tools } = await call("tools/list", {});
    if (!Array.isArray(tools)) throw new Error("no tools");
    const describe = (name: string) =>
      tools.map(record).find((tool) => tool.name === name)?.description;
    expect(describe("messages_send")).toContain(
      "blocks can be [] when artefactVersionIds has a file",
    );
    expect(describe("messages_delete")).toContain(
      "The files of the message stay. With deleteFiles true, each file that you uploaded and that nothing else uses goes for all readers, or only the ones that you name in artefactIds. The reply names each file with gone or the reason why it stays",
    );
  }));
