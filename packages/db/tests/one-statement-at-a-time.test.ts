import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { authenticateHumanJwt, parseWorkspaceId } from "@nech/auth";
import postgres from "postgres";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  loadWorkspaceShell,
} from "../src/index";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";
import { watchWire } from "./wire";

test("[control:one-statement-at-a-time] the frame of a page never sends a statement before the answer to the last one", async () => {
  const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
  const wire = watchWire(RUNTIME_URL);
  const db = createRlsDb({ connectionString: wire.url, max: 1 });
  const [workspaceId, participantId, userId, conversationId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  try {
    await admin`insert into public.workspaces (id, slug, name) values (${workspaceId}, ${`wire-${workspaceId.slice(0, 8)}`}, 'Wire')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values (${participantId}, ${workspaceId}, 'human', 'owner', ${userId}, 'Alice', 'alice')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${conversationId}, ${workspaceId}, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${conversationId}, ${workspaceId}, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values (${workspaceId}, ${conversationId}, ${participantId}, 'owner', 'authorised', 0)`;
    const workspace = parseWorkspaceId(workspaceId);
    if (!workspace.ok) throw new Error("workspace id");
    const caller = await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(db),
      await signHumanTestJwt(userId),
      workspace.value,
    );
    if (!caller.ok) throw new Error(JSON.stringify(caller.error));
    for (const run of ["new", "known", "known"]) {
      wire.reset();
      const shell = await loadWorkspaceShell(db, caller.value, {
        messageLimit: 50,
      });
      expect(shell.ok).toBe(true);
      expect(wire.trips()).toBeGreaterThan(5);
      expect([run, wire.mostInFlight()]).toEqual([run, 1]);
    }
  } finally {
    await db.close();
    wire.stop();
    await admin.end({ timeout: 5 });
  }
});

test("[control:no-parallel-statements] no function of this package starts two statements together", async () => {
  const root = join(import.meta.dir, "..", "src");
  const parallel: string[] = [];
  let files = 0;
  for await (const name of new Bun.Glob("**/*.ts").scan(root)) {
    files += 1;
    if (
      /Promise\.(?:all|allSettled|any|race)\(/u.test(
        readFileSync(join(root, name), "utf8"),
      )
    )
      parallel.push(name);
  }
  expect(files).toBeGreaterThan(20);
  expect(parallel).toEqual([]);
});
