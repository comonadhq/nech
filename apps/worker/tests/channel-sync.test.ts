import { test, expect } from "bun:test";
import type { MessageId } from "@nech/auth";
import { createWorkerDb } from "@nech/runtime";
import { channelSyncWorker } from "../src/channel-sync";
import {
  fixture,
  type Fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  idOf,
  office,
  say,
} from "../../../packages/db/tests/pending-messages-fixture";
import { adapterApp } from "../../api/tests/b20-adapter-doors.test";

const secret = "temporary-test-secret";
async function connectGitHub(
  f: Fixture,
  runtime: ReturnType<typeof adapterApp>["runtime"],
) {
  const { id: syncId } = must(
    await runtime.runChannelSyncCreate(f.human, {
      conversationId: f.conv,
      provider: "github",
      displayName: "Sales",
      targetRef: "owner/invoices",
    }),
  );
  must(
    await runtime.runChannelSyncSetCredentials(f.human, {
      syncId,
      credentialKind: "api_token",
      secret,
    }),
  );
}

async function queuePost(f: Fixture, root?: MessageId) {
  const post = await f.post(root);
  const [row] = await f.admin<
    { id: string }[]
  >`select id from public.channel_sync_deliveries where message_id=${post.id}`;
  if (!row) throw Error("delivery missing");
  return { workspaceId: f.ws, deliveryId: row.id };
}

test("concurrent replies to an internal root create one GitHub issue and comment on it", () =>
  fixture(async (f) => {
    const { runtime, secretCipher } = adapterApp(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL, 2);
    try {
      await connectGitHub(f, runtime);
      const { alice } = await office(f);
      const root = await idOf(say(f, alice, f.conv, { syncExternal: false }));
      const earlier = await queuePost(f, root);
      const later = await queuePost(f, root);
      const creating = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const calls: string[] = [];
      const worker = channelSyncWorker(db, secretCipher, async (_, request) => {
        const call = calls.push(request.method + " " + request.path);
        if (call === 1) {
          creating.resolve();
          await release.promise;
        }
        return {
          status: 201,
          headers: {},
          body: Buffer.from(
            JSON.stringify({
              id: 100 + call,
              number: request.path.endsWith("/issues") ? 41 + call : undefined,
            }),
          ),
        };
      });
      const first = worker.run(earlier);
      try {
        await creating.promise;
        await worker.run(later);
      } finally {
        release.resolve();
        await first;
      }
      const issues = "POST /repos/owner/invoices/issues";
      expect(calls).toEqual([issues]);
      expect(await worker.due()).toContainEqual(later);
      await worker.run(later);
      expect(calls).toEqual([issues, issues + "/42/comments"]);
      const [comment] =
        await f.admin`select status,provider_message_id from public.channel_sync_deliveries where id=${later.deliveryId}`;
      expect(comment).toEqual({ status: "sent", provider_message_id: "102" });
    } finally {
      await db.close();
      await runtime.dispose();
    }
  }));

test("[control:sync-retry] a provider refusal cannot store its response or a token, and only temporary errors retry", () =>
  fixture(async (f) => {
    const { runtime, secretCipher } = adapterApp(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    try {
      await connectGitHub(f, runtime);
      const job = await queuePost(f);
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
          await f.admin`select * from public.channel_sync_deliveries where id=${job.deliveryId}`;
        expect(state).toMatchObject({
          attempt,
          status: attempt === 3 ? "dead_letter" : "pending",
          lease_token: null,
          last_failure_code: attempt === 3 ? "rejected" : "temporary",
        });
        expect(JSON.stringify(state)).not.toContain(secret);
        await worker.run(job);
        expect(paths).toHaveLength(attempt);
        await f.admin`update public.channel_sync_deliveries set next_attempt_at=now() where id=${job.deliveryId}`;
      }
      expect(paths).toEqual(
        Array(3).fill("https://api.github.com/repos/owner/invoices/issues"),
      );
    } finally {
      await db.close();
      await runtime.dispose();
    }
  }));

test.each([
  {
    name: "exhausted quota",
    headers: { "x-ratelimit-remaining": "0" },
    body: "",
    delay: 180,
  },
  {
    name: "retry after",
    headers: { "retry-after": "60" },
    body: "",
    delay: 60,
  },
  {
    name: "bounded retry",
    headers: { "retry-after": "99999" },
    body: "",
    delay: 3600,
  },
  {
    name: "secondary limit",
    headers: {},
    body: '{"message":"You have exceeded a secondary rate limit."}',
    delay: 60,
  },
  {
    name: "abuse detection",
    headers: {},
    body: "Abuse detection mechanism",
    delay: 60,
  },
  {
    name: "permission denied",
    headers: { "x-ratelimit-remaining": "12" },
    body: "Resource not accessible by integration",
    delay: null,
  },
])("GitHub 403: $name", ({ headers, body, delay }) =>
  fixture(async (f) => {
    const { runtime, secretCipher } = adapterApp(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    try {
      await connectGitHub(f, runtime);
      const job = await queuePost(f);
      const before = Date.now();
      const reset = String(Math.floor(before / 1000) + 180);
      const worker = channelSyncWorker(db, secretCipher, async () => ({
        status: 403,
        headers:
          "x-ratelimit-remaining" in headers
            ? { ...headers, "x-ratelimit-reset": reset }
            : headers,
        body: Buffer.from(body),
      }));
      await worker.run(job);
      const [state] = await f.admin<
        { next_attempt_at: Date }[]
      >`select status,attempt,dead_letter_reason,next_attempt_at from public.channel_sync_deliveries where id=${job.deliveryId}`;
      if (!state) throw Error("delivery missing");
      if (delay === null) {
        expect(state).toMatchObject({
          status: "dead_letter",
          attempt: 1,
          dead_letter_reason: "rejected",
        });
        return;
      }
      expect(state).toMatchObject({
        status: "pending",
        attempt: 1,
        dead_letter_reason: null,
      });
      expect(state.next_attempt_at.getTime()).toBeGreaterThanOrEqual(
        before + delay * 1000 - 1000,
      );
      expect(state.next_attempt_at.getTime()).toBeLessThanOrEqual(
        Date.now() + delay * 1000 + 1000,
      );
      expect(await worker.due()).not.toContainEqual(job);
    } finally {
      await db.close();
      await runtime.dispose();
    }
  }),
);
