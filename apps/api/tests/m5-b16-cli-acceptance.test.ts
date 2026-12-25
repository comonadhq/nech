import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import postgres from "postgres";
import { hashBearerToken } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
} from "@nech/runtime";
import { createApiApp, createJoseJwtVerifier } from "../src";

const home = mkdtempSync(join(tmpdir(), "m5-cli-"));
const admin = postgres(
  process.env.NECH_TEST_ADMIN_DB_URL ??
    "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
  { prepare: false, onnotice: () => {} },
);
const db = createRlsDb({
  connectionString:
    process.env.NECH_TEST_RUNTIME_DB_URL ??
    "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres",
  max: 6,
});
const runtime = createProcessRuntime(createRlsProcessLayer(db));
const workspace = randomUUID();
const channel = randomUUID();
const requester = randomUUID();
const agent = randomUUID();
const outsider = randomUUID();
const contact = randomUUID();
const artefact = randomUUID();
const version = randomUUID();
const memoryScopes = ["memory:read", "memory:write"];
const urlSource = "url:https://example.test/evidence";
const create = [
  "memories",
  "create",
  "--scope",
  "conversation",
  "--conversation",
  channel,
  "--kind",
  "fact",
  "--title",
  "Maintenance window",
];
function obj(value: unknown) {
  if (!isRecord(value)) throw new Error("Expected response object");
  return value;
}
function token() {
  return "nech_pat_" + randomBytes(32).toString("base64url");
}
async function credential(participant: string, scopes: string[]) {
  const secret = token();
  const connection = randomUUID();
  await admin`insert into public.connections (id,workspace_id,participant_id,transport,provider) values (${connection}::uuid,${workspace}::uuid,${participant}::uuid,'mcp','chatgpt')`;
  await admin`insert into private.credentials (id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes)
 values (${randomUUID()}::uuid,${workspace}::uuid,${participant}::uuid,${connection}::uuid,'machine',${hashBearerToken(secret)},${scopes}::text[])`;
  return secret;
}
const guest = token();
let askToken: string;
let answerToken: string;
let memoryToken: string;
let message: string;
const app = createApiApp({
  runtime,
  lookupStore: createPgCredentialLookupStore(db),
  jwtVerifier: createJoseJwtVerifier({
    mode: "jwks",
    jwks: { keys: [] },
    issuer: "https://issuer.example.test",
    audience: "authenticated",
  }),
});
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req) => app.fetch(req),
});
async function cli(
  credential: string,
  args: string[],
  expected: number | null = 0,
) {
  const proc = Bun.spawn(
    [process.execPath, "packages/sdk/cli/src/nech.ts", ...args, "--json"],
    {
      cwd: resolve(import.meta.dir, "../../.."),
      env: {
        HOME: home,
        NECH_API_URL: server.url.origin,
        NECH_TOKEN: credential,
        NECH_WORKSPACE_ID: workspace,
      },
      stdin: new Blob(["Freeze starts at 17:00."]),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [exit, out, err] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect(out + err).not.toContain(credential);
  if (expected !== null)
    expect(exit, args.slice(0, 2).join(" ") + " " + err + " " + out).toBe(
      expected,
    );
  const response = obj(JSON.parse(out));
  if (exit) expect(response.exitCode).toBe(exit);
  else expect(err).toBe("");
  return response;
}
async function ask() {
  const result = await cli(askToken, [
    "knowledge",
    "ask",
    "--conversation",
    channel,
    "--to",
    agent,
    "--question",
    "When is the freeze?",
    "--purpose",
    "Plan the rollout",
  ]);
  return String(obj(result.request).id);
}

beforeAll(async () => {
  await admin`insert into public.workspaces (id,slug,name) values (${workspace}::uuid,${"cli-" + workspace.slice(0, 12)},'CLI acceptance')`;
  await admin`insert into public.participants (id,workspace_id,kind,role,display_name,handle) values
 (${requester}::uuid,${workspace}::uuid,'agent','member','Requester','requester-cli'),
 (${agent}::uuid,${workspace}::uuid,'agent','member','Responder','responder-cli'),
 (${outsider}::uuid,${workspace}::uuid,'agent','member','Outsider','outsider-cli'),
 (${contact}::uuid,${workspace}::uuid,'external_contact','contact','Visitor','visitor-cli')`;
  const person = randomUUID();
  await admin`insert into public.participants (id,workspace_id,kind,role,user_id,display_name) values (${person}::uuid,${workspace}::uuid,'human','owner',${randomUUID()}::uuid,'Person')`;
  await admin`update public.participants set owner_participant_id = ${person}::uuid where id in (${requester}::uuid,${agent}::uuid)`;
  const contactId = randomUUID();
  await admin`insert into public.contacts(id,workspace_id,participant_id,external_identifier,scopes) values (${contactId}::uuid,${workspace}::uuid,${contact}::uuid,'guest@example.test',array['messages:read'])`;
  await admin`insert into private.credentials(id,workspace_id,participant_id,contact_id,principal_kind,token_hash,scopes) values (${randomUUID()}::uuid,${workspace}::uuid,${contact}::uuid,${contactId}::uuid,'external-contact',${hashBearerToken(guest)},array['messages:read'])`;
  await admin`insert into public.conversations (id,workspace_id,kind) values (${channel}::uuid,${workspace}::uuid,'public_channel')`;
  await admin`insert into public.channels (conversation_id,workspace_id,slug,name) values (${channel}::uuid,${workspace}::uuid,'general','General')`;
  await admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values
 (${workspace}::uuid,${channel}::uuid,${requester}::uuid,'member'),(${workspace}::uuid,${channel}::uuid,${agent}::uuid,'member')`;
  await admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number) values (${artefact}::uuid,${workspace}::uuid,${channel}::uuid,${agent}::uuid,'Evidence',1)`;
  await admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
 values (${version}::uuid,${workspace}::uuid,${channel}::uuid,${artefact}::uuid,1,${agent}::uuid,'proof.md','text/markdown','text/markdown',128,repeat('a',64),'artefacts',${[workspace, artefact, version].join("/")},'clean',now(),'cli-artefact',repeat('b',64))`;
  askToken = await credential(requester, [
    "knowledge:read",
    "knowledge:write",
    "requests:write",
    "messages:send",
  ]);
  answerToken = await credential(agent, ["knowledge:write"]);
  memoryToken = await credential(agent, memoryScopes);
  message = String(
    (
      await cli(askToken, [
        "messages",
        "send",
        "--conversation",
        channel,
        "--text",
        "Freeze on Friday",
      ])
    ).id,
  );
}, 30000);
afterAll(async () => {
  await server.stop(true);
  await runtime.dispose();
  await db.close();
  await admin`delete from public.outbox_events where workspace_id = ${workspace}::uuid`;
  await admin.end();
  rmSync(home, { recursive: true, force: true });
});

describe("[control:b16-m5-acceptance] CLI principals use their own receipts and scopes", () => {
  test("KNOWLEDGE-SCOPE-01 withholds content and denies non-member requests and contact discovery", async () => {
    const id = await ask();
    await cli(answerToken, [
      "knowledge",
      "answer",
      id,
      "--outcome",
      "restricted",
    ]);
    const result = await cli(askToken, ["knowledge", "get", id]);
    expect(result.response).toMatchObject({
      outcome: "restricted",
      answer: null,
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
    });
    const stranger = await credential(outsider, ["knowledge:write"]);
    await cli(
      stranger,
      [
        "knowledge",
        "ask",
        "--to",
        agent,
        "--conversation",
        channel,
        "--question",
        "When?",
        "--purpose",
        "Planning",
      ],
      3,
    );
    expect(obj((await cli(guest, ["whoami"])).participant).participantId).toBe(
      contact,
    );
    await cli(guest, ["agents", "find"], 3);
  });
  test("MEMORY-CONFLICT-01 concurrent title changes preserve hidden sources through recovery", async () => {
    const full = await credential(agent, [...memoryScopes, "messages:read"]);
    const created = await cli(full, [
      ...create,
      "--summary",
      "Fridays",
      "--body-stdin",
      "--tag",
      "a",
      "--tag",
      "b",
      "--tag",
      "c",
      "--domain",
      "ops",
      "--domain",
      "billing",
      "--source",
      "msg:" + message,
      "--source",
      urlSource,
    ]);
    const id = String(obj(created.record).id);
    const get = ["memories", "get", id];
    const before = await cli(memoryToken, get);
    expect(before.latestSources).toMatchObject([
      { redacted: true },
      { redacted: false },
    ]);
    const update = [
      "memories",
      "update",
      id,
      "--expected-version",
      "1",
      "--title",
    ];
    const otherWriter = await credential(agent, memoryScopes);
    const results = await Promise.all([
      cli(memoryToken, [...update, "Friday freeze"], null),
      cli(otherWriter, [...update, "Schedule freeze"], null),
    ]);
    expect(results.map((result) => result.exitCode ?? 0).sort()).toEqual([
      0, 5,
    ]);
    expect(obj(results.find((result) => result.record)?.record).version).toBe(
      2,
    );
    expect(
      results.find((result) => result.exitCode === 5)?.error,
    ).toMatchObject({
      code: "MEMORY_VERSION_CONFLICT",
      details: { memoryId: id, currentVersion: 2 },
    });
    const reread = await cli(memoryToken, get);
    await cli(memoryToken, [
      "memories",
      "update",
      id,
      "--expected-version",
      String(obj(reread.record).currentVersion),
      "--title",
      "Release freeze",
    ]);
    const final = await cli(full, get);
    expect(final.record).toMatchObject({
      currentVersion: 3,
      title: "Release freeze",
      summary: "Fridays",
      tags: ["a", "b", "c"],
      knowledgeDomains: obj(before.record).knowledgeDomains,
      body: "Freeze starts at 17:00.",
    });
    expect(final.latestSources).toMatchObject([
      { kind: "message", messageId: message },
      { kind: "url", url: urlSource.slice(4) },
    ]);
  });
  test("rejects a previous claim receipt after the same actor claims again", async () => {
    const worker = await credential(agent, ["requests:write"]);
    const created = await cli(askToken, [
      "requests",
      "create",
      "--conversation",
      channel,
      "--claimable",
      "--title",
      "Check",
      "--body",
      "Inspect",
    ]);
    const id = String(obj(created.request).id);
    const claim = ["requests", "claim", id];
    const old = String((await cli(worker, claim)).claimedLeaseToken);
    await cli(worker, ["requests", "release", id, "--lease-token", old]);
    const current = String((await cli(worker, claim)).claimedLeaseToken);
    expect(current).not.toBe(old);
    const respond = [
      "requests",
      "respond",
      id,
      "--text",
      "Done",
      "--lease-token",
    ];
    const stale = await cli(worker, [...respond, old], 5);
    expect(obj(stale.error).code).toBe("CLAIM_LEASE_STALE");
    await cli(worker, [...respond, current]);
  });
});

test("[control:b16-cli-source-scopes] each source requires its own read scope and URL sources require none", async () => {
  const knowledge = await ask();
  async function count(answer: boolean) {
    const [row] = answer
      ? await admin`select count(*)::int as n from public.knowledge_responses where workspace_id=${workspace}::uuid`
      : await admin`select count(*)::int as n from public.memory_versions where workspace_id=${workspace}::uuid`;
    return Number(row?.n);
  }
  async function pair(args: string[], scope: string, answer = false) {
    const before = await count(answer);
    const base = answer ? answerToken : memoryToken;
    if (scope) {
      const denied = await cli(base, args, 3);
      expect(obj(denied.error).code).toBe("FORBIDDEN");
      expect(await count(answer)).toBe(before);
    }
    const granted = scope
      ? await credential(agent, [
          ...(answer ? ["knowledge:write"] : memoryScopes),
          scope,
        ])
      : base;
    const result = await cli(granted, args);
    expect(await count(answer)).toBe(before + 1);
    return result;
  }
  for (const [ref, scope] of [
    ["msg:" + message, "messages:read"],
    ["art:" + version, "artefacts:read"],
    ["kr:" + knowledge, "knowledge:read"],
    [urlSource, ""],
  ] satisfies [string, string][]) {
    if (!ref.startsWith("kr:"))
      await pair(
        [
          "knowledge",
          "answer",
          await ask(),
          "--outcome",
          "answered",
          "--answer",
          "Friday",
          "--source",
          ref,
        ],
        scope,
        true,
      );
    const created = await pair([...create, "--source", ref], scope);
    const id = String(obj(created.record).id);
    if (scope) {
      const disputed = await cli(memoryToken, create);
      const target = String(obj(disputed.record).id);
      await cli(memoryToken, [
        "memories",
        "dispute",
        target,
        "--expected-version",
        "1",
        "--reason",
        "Wrong evidence",
      ]);
      await pair(
        [
          "memories",
          "resolve",
          target,
          "--expected-version",
          "2",
          "--resolution",
          "updated",
          "--source",
          ref,
        ],
        scope,
      );
      const seed = await cli(memoryToken, create);
      await pair(
        [
          "memories",
          "update",
          String(obj(seed.record).id),
          "--expected-version",
          "1",
          "--source",
          ref,
        ],
        scope,
      );
    }
    await pair(
      [
        "memories",
        "update",
        id,
        "--expected-version",
        "1",
        "--title",
        "New schedule",
      ],
      "",
    );
  }
}, 30000);
