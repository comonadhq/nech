import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import postgres from "postgres";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import { timeStatement } from "../src/server-timing";

const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
const db = createRlsDb({
  connectionString: RUNTIME_URL,
  max: 6,
  onStatement: timeStatement,
});
const runtime = createProcessRuntime(createRlsProcessLayer(db));
const app = createApiApp({
  runtime,
  lookupStore: createPgCredentialLookupStore(db),
  jwtVerifier: createTestHumanJwtVerifier(),
});

const workspace = randomUUID();
const person = randomUUID();
const aiToken = `nech_pat_${randomBytes(32).toString("base64url")}`;
const personToken = signHumanTestJwt(person);
const SHELL = "/v1/workspace-shell";
const WORKSPACES = "/v1/me/workspaces";
const FORM =
  /^total;dur=\d+\.\d, processor;dur=\d+\.\d, database;dur=\d+\.\d;desc="(\d+)"$/u;

const read = (path: string, token = personToken, id = workspace) =>
  app.request(path, {
    headers: { authorization: `Bearer ${token}`, "x-nech-workspace-id": id },
  });
const timingOf = (response: Response) => response.headers.get("server-timing");
const statementsOf = (response: Response) =>
  Number(FORM.exec(timingOf(response) ?? "")?.[1]);

beforeAll(async () => {
  const human = randomUUID();
  const ai = randomUUID();
  const connection = randomUUID();
  await admin`insert into public.workspaces (id, slug, name) values (${workspace}, ${`timing-${workspace.slice(0, 8)}`}, 'Timing')`;
  await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${human}, ${workspace}, 'human', 'owner', ${person}, 'Alice')`;
  await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${ai}, ${workspace}, 'agent', 'member', 'Codex', ${human})`;
  await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status) values (${connection}, ${workspace}, ${ai}, 'mcp', 'codex', 'active')`;
  await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, usage, token_prefix, token_hint, token_hash, scopes, created_by_participant_id) values (${randomUUID()}, ${workspace}, ${ai}, ${connection}, 'machine', 'bearer', 'nech_pat_', 'hint', ${hashBearerToken(aiToken)}, ${["messages:read"]}, ${human})`;
});

afterAll(async () => {
  await runtime.dispose();
  await db.close();
  await admin.end();
});

test("[control:api-timing-person] a person gets the time of the two reads of a page frame, with fixed names and numbers only", async () => {
  for (const path of [SHELL, WORKSPACES]) {
    const response = await read(path);
    expect([path, response.status]).toEqual([path, 200]);
    expect(timingOf(response)).toMatch(FORM);
    expect(statementsOf(response)).toBeGreaterThan(0);
  }
});

test("[control:api-timing-nobody-else] an AI, a refusal and each other read have no time", async () => {
  const answers = {
    "an AI": [await read(SHELL, aiToken), 200],
    "no token": [await app.request(SHELL), 401],
    "a different Workspace": [
      await read(SHELL, personToken, randomUUID()),
      403,
    ],
    "an unknown channel": [await read(`${SHELL}?channelSlug=none`), 404],
    "a wrong question": [await read(`${SHELL}?messageLimit=text`), 400],
    "a different read": [await read("/v1/participants/agents"), 200],
  } as const;
  for (const [name, [response, status]] of Object.entries(answers))
    expect([name, response.status, timingOf(response)]).toEqual([
      name,
      status,
      null,
    ]);
});

test("[control:api-timing-late-fault] an error after the read gives an answer 500 with no time", async () => {
  const broken = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: createTestHumanJwtVerifier(),
    onRequestSpan: () => {
      throw new Error("the span failed");
    },
  });
  const response = await broken.request(WORKSPACES, {
    headers: { authorization: `Bearer ${personToken}` },
  });
  expect([response.status, timingOf(response)]).toEqual([500, null]);
});

test("[control:api-timing-own-statements] reads at the same time count only their own statements", async () => {
  const shell = statementsOf(await read(SHELL));
  const workspaces = statementsOf(await read(WORKSPACES));
  expect(shell).toBeGreaterThan(workspaces);
  const together = await Promise.all(
    Array.from({ length: 24 }, (_, index) =>
      read(index % 2 === 0 ? SHELL : WORKSPACES),
    ),
  );
  expect(together.map(statementsOf)).toEqual(
    together.map((_, index) => (index % 2 === 0 ? shell : workspaces)),
  );
});
