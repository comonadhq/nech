import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { parseIdempotencyKey } from "@nech/auth";
import { fixture, must } from "./b17-schema-counts.test";
import { RUNTIME_URL } from "./test-env";
import {
  MAX_REALTIME_NOTIFICATION_BYTES,
  EMPTY_REALTIME_OBJECT_IDS,
  createRealtimeListener,
  createRequestInTx,
  requestApprovalInTx,
  setPolicyInTx,
  verifyRealtimeAccess,
  withApprovalTransaction,
  withRlsTransaction,
  parseRealtimeNotification,
} from "@nech/db";

test("[control:b19-realtime-parse] governance notifications require exactly the IDs for their scope", () => {
  const w = randomUUID(),
    c = randomUUID(),
    p = randomUUID(),
    q = randomUUID(),
    v = randomUUID();
  const policy = { t: "policy.updated", w };
  for (const payload of [
    { t: "approval.updated", w, c, v },
    { ...policy, s: "w" },
    { ...policy, s: "p", p },
    { ...policy, s: "c", c },
    { ...policy, s: "r", c, q },
  ]) {
    const raw = JSON.stringify(payload).padEnd(MAX_REALTIME_NOTIFICATION_BYTES);
    expect<unknown>(parseRealtimeNotification(raw)).toEqual({
      ok: true,
      value: payload,
    });
    expect(parseRealtimeNotification(raw + " ").ok).toBe(false);
    for (const key of Object.keys(payload)) {
      expect(
        parseRealtimeNotification(
          JSON.stringify({ ...payload, [key]: undefined }),
        ).ok,
      ).toBe(false);
      for (const bad of ["invalid", null, 42]) {
        expect(
          parseRealtimeNotification(JSON.stringify({ ...payload, [key]: bad }))
            .ok,
        ).toBe(false);
      }
    }
    for (const key of ["c", "q", "p", "v", "s", "text"]) {
      if (key in payload) continue;
      expect(
        parseRealtimeNotification(
          JSON.stringify({
            ...payload,
            [key]: key === "s" ? "c" : randomUUID(),
          }),
        ).ok,
      ).toBe(false);
    }
  }
});

test("the live governance triggers emit compact IDs and approval reads check every anchor and scope", () =>
  fixture(async (f) => {
    const { ws: w, conv: c } = f;
    const { principal } = await f.joinContact();
    const p = principal.participantId;
    const q = must(
      await withRlsTransaction(f.db, principal, (tx) =>
        createRequestInTx(tx, principal, {
          conversationId: c,
          assigneeParticipantId: f.owner,
          title: "Review",
          body: "Review the draft",
          input: {},
          requiresReview: false,
          expiresInSeconds: 3600,
          threadRootMessageId: null,
          causationMessageId: null,
          idempotencyKey: must(parseIdempotencyKey(randomUUID())),
        }),
      ),
    ).request.id;
    async function approval(link: { requestId?: string } = {}) {
      return must(
        await withApprovalTransaction(f.db, principal, (tx) =>
          requestApprovalInTx(tx, {
            conversationId: c,
            requiredApproverParticipantId: f.owner,
            action: "publish",
            parameters: {},
            parametersSha256:
              "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
            reason: "Review",
            consequences: "Publish the draft",
            idempotencyKey: randomUUID(),
            expiresInSeconds: null,
            ...link,
          }),
        ),
      ).approvalId;
    }
    const old = await approval();
    const late = await f.joinContact();
    const noLinkScope = await f.joinContact({
      historyMode: "authorised",
      scopes: ["messages:read", "approvals:read"],
    });
    const noApprovalScope = await f.joinContact({ scopes: ["messages:read"] });
    const linked = await approval({ requestId: q });
    const received: string[] = [];
    const last = Promise.withResolvers<void>();
    const listener = must(
      await createRealtimeListener({
        connectionString: RUNTIME_URL,
        onNotification(raw) {
          const parsed = parseRealtimeNotification(raw);
          if (parsed.ok === false) return;
          const event = parsed.value;
          if (
            (event.t === "approval.updated" || event.t === "policy.updated") &&
            event.w === w
          ) {
            received.push(raw);
            if (event.t === "policy.updated" && event.s === "p") last.resolve();
          }
        },
      }),
    );
    try {
      const v = await approval();
      for (const target of [
        { scope: "workspace" },
        { scope: "channel", conversationId: c },
        { scope: "request", requestId: q },
        { scope: "participant", participantId: p },
      ]) {
        must(
          await withRlsTransaction(f.db, f.human, (tx) =>
            setPolicyInTx(tx, {
              target,
              expectedVersion: 0,
              rules: { maxHopDepth: 2 },
            }),
          ),
        );
      }
      await last.promise;
      expect(received.map((raw) => JSON.parse(raw))).toEqual([
        { t: "approval.updated", w, c, v },
        { t: "policy.updated", w, s: "w" },
        { t: "policy.updated", w, s: "c", c },
        { t: "policy.updated", w, s: "r", c, q },
        { t: "policy.updated", w, s: "p", p },
      ]);
      for (const raw of received)
        expect(Buffer.byteLength(raw)).toBeLessThan(
          MAX_REALTIME_NOTIFICATION_BYTES,
        );
      const approvalIds = [old, linked, v];
      for (const [reader, canReadApprovals, visible] of [
        [f.human, true, approvalIds],
        [principal, true, approvalIds],
        [late.principal, true, [v]],
        [noLinkScope.principal, true, [old, v]],
        [noApprovalScope.principal, false, []],
      ] as const) {
        const access = must(
          await verifyRealtimeAccess(f.db, reader, [c], {
            ...EMPTY_REALTIME_OBJECT_IDS,
            approvalIds,
          }),
        );
        expect(access.allowed.has(c)).toBe(true);
        expect(access.canReadApprovals).toBe(canReadApprovals);
        expect(access.visible.approvalIds).toEqual(visible);
      }
    } finally {
      await listener.close();
    }
  }));
