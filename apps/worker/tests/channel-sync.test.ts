import { test, expect } from "bun:test";
import { createWorkerDb } from "@nech/runtime";
import { channelSyncWorker } from "../src/channel-sync";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import { adapterApp } from "../../api/tests/b20-adapter-doors.test";

test("[control:sync-retry] a provider refusal cannot store its response or a token, and only temporary errors retry", () =>
  fixture(async (f) => {
    const { runtime, secretCipher } = adapterApp(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    try {
      const { id: syncId } = must(
        await runtime.runChannelSyncCreate(f.human, {
          conversationId: f.conv,
          provider: "github",
          displayName: "Sales",
          targetRef: "owner/invoices",
        }),
      );
      const secret = "temporary-test-secret";
      must(
        await runtime.runChannelSyncSetCredentials(f.human, {
          syncId,
          credentialKind: "api_token",
          secret,
        }),
      );
      const post = await f.post();
      const [row] = await f.admin<
        { id: string }[]
      >`select id from public.channel_sync_deliveries where message_id=${post.id}`;
      if (!row) throw Error("delivery missing");
      const job = { workspaceId: f.ws, deliveryId: row.id };
      const status = [429, 503, 403];
      const paths: string[] = [];
      const worker = channelSyncWorker(
        db,
        secretCipher,
        async (origin, request) => {
          paths.push(origin + request.path);
          return {
            status: status.shift() ?? 500,
            headers: {},
            body: Buffer.from(secret),
          };
        },
      );
      for (const attempt of [1, 2, 3]) {
        await worker.run(job);
        const [state] =
          await f.admin`select * from public.channel_sync_deliveries where id=${row.id}`;
        expect(state).toMatchObject({
          attempt,
          status: attempt === 3 ? "dead_letter" : "pending",
          lease_token: null,
          last_failure_code: attempt === 3 ? "rejected" : "temporary",
        });
        expect(JSON.stringify(state)).not.toContain(secret);
        await worker.run(job);
        expect(paths).toHaveLength(attempt);
        await f.admin`update public.channel_sync_deliveries set next_attempt_at=now() where id=${row.id}`;
      }
      expect(paths).toEqual(
        Array(3).fill("https://api.github.com/repos/owner/invoices/issues"),
      );
    } finally {
      await db.close();
      await runtime.dispose();
    }
  }));
