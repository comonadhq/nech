import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateAdapterSender,
  parseAdapterId,
  parseIdempotencyKey,
} from "@nech/auth";
import { emailFixture as fixture, must } from "./b17-schema-counts.test";
import { requestApproval } from "./b19-approvals-sql.test";
import {
  setAdapter,
  bindMyEmailAdapter,
  claimAdapterReplayInTx,
  revokeAdapterBinding,
} from "../src/adapters";
import { appendMessage } from "../src/messaging";
import { decideApprovalInTx, withApprovalTransaction } from "../src/approvals";
import { createPgAdapterLookupStore, withRlsTransaction } from "../src/rls";
test("A duplicate adapter event rolls back both canonical commands", () =>
  fixture(async (f) => {
    const setup = must(
      await withRlsTransaction(f.db, f.human, async (tx) => {
        const a = await setAdapter(tx, {
          adapterId: null,
          kind: "email",
          expectedVersion: 0,
          settings: {
            displayName: "Team",
            emailFrom: "team@example.org",
            emailReplyDomain: "example.org",
          },
        });
        if (!a.adapterId) throw Error(a.outcome);
        const b = await bindMyEmailAdapter(tx, a.adapterId, "ada@example.org");
        if (!b.bindingId) throw Error(b.outcome);
        return {
          ok: true,
          value: {
            adapterId: must(parseAdapterId(a.adapterId)),
            bindingId: b.bindingId,
          },
        };
      }),
    );
    const actor = must(
      await authenticateAdapterSender(
        createPgAdapterLookupStore(f.db),
        setup.adapterId,
        { kind: "email", email: "ada@example.org" },
      ),
    );
    const adapterEvent = { adapterId: setup.adapterId, eventId: randomUUID() };
    expect(
      must(
        await withRlsTransaction(f.db, actor, async (tx) => ({
          ok: true,
          value: await claimAdapterReplayInTx(tx, adapterEvent),
        })),
      ),
    ).toBe("claimed");
    const checks = [];
    for (const state of ["changed", "unconfirmed", "deleted", "banned"]) {
      await f.admin`update auth.users set email=${state === "changed" ? "new@example.org" : "ada@example.org"}, email_confirmed_at=case when ${state === "unconfirmed"} then null else now() end,deleted_at=case when ${state === "deleted"} then now() end,banned_until=case when ${state === "banned"} then now()+interval '1 hour' end where id=${f.user}`;
      const resolved = await authenticateAdapterSender(
        createPgAdapterLookupStore(f.db),
        setup.adapterId,
        { kind: "email", email: "ada@example.org" },
      );
      const claim = must(
        await withRlsTransaction(f.db, actor, async (tx) => ({
          ok: true,
          value: await claimAdapterReplayInTx(tx, adapterEvent),
        })),
      );
      checks.push([resolved.ok, claim]);
    }
    expect(checks).toEqual(Array(4).fill([false, "forbidden"]));
    await f.admin`update auth.users set banned_until=null where id=${f.user}`;
    const { principal } = await f.joinContact();
    const ask = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID()),
      principal,
    );
    const post = () =>
      appendMessage(f.db, actor, {
        conversationId: f.conv,
        blocks: [{ type: "text", text: "Duplicate" }],
        idempotencyKey: must(parseIdempotencyKey(randomUUID())),
        adapterEvent,
      });
    const decide = () =>
      withApprovalTransaction(f.db, actor, (tx) =>
        decideApprovalInTx(tx, {
          approvalId: ask.approval_id,
          decision: "approve",
          idempotencyKey: randomUUID(),
          adapterEvent,
        }),
      );
    const snapshot = async () => [
      ...(await f.admin`select id,blocks from public.messages where workspace_id=${f.ws} order by id`),
      ...(await f.admin`select status from public.approvals where id=${ask.approval_id}`),
      ...(await f.admin`select id from public.outbox_events where workspace_id=${f.ws} order by id`),
    ];
    const before = await snapshot();
    for (const run of [post, decide])
      expect(await run()).toEqual({
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "duplicate",
          replayed: true,
        },
      });
    expect(await snapshot()).toEqual(before);
    expect(
      must(
        await withRlsTransaction(f.db, f.human, async (tx) => ({
          ok: true,
          value: await revokeAdapterBinding(tx, setup.bindingId),
        })),
      ),
    ).toEqual({ outcome: "ok" });
    for (const run of [post, decide]) expect((await run()).ok).toBe(false);
    expect(await snapshot()).toEqual(before);
  }));
