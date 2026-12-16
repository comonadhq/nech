import { expect, test } from "bun:test";
import * as database from "../src";
import { createSecretCipher } from "@nech/auth";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import {
  authenticateAdapterSender,
  parseAdapterId,
  parseIdempotencyKey,
} from "@nech/auth";
import {
  emailFixture as fixture,
  must,
  type Fixture,
} from "./b17-schema-counts.test";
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
async function boundAdapter(f: Fixture) {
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
  return { ...setup, actor };
}
test("A duplicate adapter event rolls back both canonical commands", () =>
  fixture(async (f) => {
    const setup = await boundAdapter(f);
    const { actor } = setup;
    const adapterEvent = {
      adapterId: setup.adapterId,
      bindingId: actor.bindingId,
      eventId: randomUUID(),
    };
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

test("Relinking an adapter binding rejects an in-flight command from the revoked binding", () =>
  fixture(async (f) => {
    const adapter = must(
      await withRlsTransaction(f.db, f.human, async (tx) => {
        const a = await setAdapter(tx, {
          adapterId: null,
          kind: "telegram",
          expectedVersion: 0,
          settings: {
            displayName: "Notify",
            telegramBotUsername: "notify_bot",
          },
        });
        if (!a.adapterId) throw Error(a.outcome);
        return { ok: true, value: must(parseAdapterId(a.adapterId)) };
      }),
    );
    const link = async (telegramUserId: number, eventId: string) => {
      const codeHash = createHash("sha256").update(randomUUID()).digest("hex");
      const created = must(
        await withRlsTransaction(f.db, f.human, async (tx) => ({
          ok: true,
          value: await database.createMyAdapterLinkCode(tx, adapter, codeHash),
        })),
      );
      if (created.outcome !== "ok") throw Error(created.outcome);
      const consumed = await database.consumeAdapterLinkCode(
        f.db,
        adapter,
        codeHash,
        telegramUserId,
        telegramUserId,
        eventId,
      );
      if (consumed.outcome !== "ok" || !consumed.bindingId)
        throw Error(consumed.outcome);
      return consumed.bindingId;
    };
    const oldBinding = await link(101, "link-1");
    const staleActor = must(
      await authenticateAdapterSender(
        createPgAdapterLookupStore(f.db),
        adapter,
        { kind: "telegram", telegramUserId: 101 },
      ),
    );
    expect(String(staleActor.bindingId)).toBe(oldBinding);
    const newBinding = await link(202, "link-2");
    expect(newBinding).not.toBe(oldBinding);
    const { principal } = await f.joinContact();
    const ask = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID()),
      principal,
    );
    const post = await appendMessage(f.db, staleActor, {
      conversationId: f.conv,
      blocks: [{ type: "text", text: "From revoked Telegram" }],
      idempotencyKey: must(parseIdempotencyKey(randomUUID())),
      adapterEvent: {
        adapterId: adapter,
        bindingId: staleActor.bindingId,
        eventId: "msg-from-old-binding",
      },
    });
    const decision = await withApprovalTransaction(f.db, staleActor, (tx) =>
      decideApprovalInTx(tx, {
        approvalId: ask.approval_id,
        decision: "approve",
        idempotencyKey: randomUUID(),
        adapterEvent: {
          adapterId: adapter,
          bindingId: staleActor.bindingId,
          eventId: "decide-from-old-binding",
        },
      }),
    );
    expect([post.ok, decision.ok]).toEqual([false, false]);
    expect(
      await f.admin`select id from public.messages where workspace_id=${f.ws} and blocks::text like '%From revoked Telegram%'`,
    ).toHaveLength(0);
    expect(
      (
        await f.admin`select status from public.approvals where id=${ask.approval_id}`
      )[0]?.status,
    ).toBe("pending");
  }));

test("Only one admin can rotate an active adapter credential to a new key", () =>
  fixture(async (f) => {
    const { adapterId, actor } = await boundAdapter(f);
    const k1 = randomBytes(32),
      k2 = randomBytes(32);
    const old = createSecretCipher({
      activeKeyId: "k1",
      keys: new Map([["k1", k1]]),
    });
    const both = createSecretCipher({
      activeKeyId: "k2",
      keys: new Map([
        ["k1", k1],
        ["k2", k2],
      ]),
    });
    const current = createSecretCipher({
      activeKeyId: "k2",
      keys: new Map([["k2", k2]]),
    });
    const secretId = randomUUID(),
      plain = randomBytes(32);
    const context = {
      workspaceId: f.ws,
      adapterId,
      purpose: "resend_api_key",
      secretId,
    } as const;
    const envelope = must(old.sealAdapter(plain, context));
    expect(
      must(
        await withRlsTransaction(f.db, f.human, async (tx) => ({
          ok: true,
          value: await database.setAdapterCredential(
            tx,
            adapterId,
            context.purpose,
            secretId,
            envelope,
          ),
        })),
      ),
    ).toEqual({ outcome: "ok" });
    const read = async () => {
      const [row] = await database.loadAdapterIntakeConfig(
        f.db,
        adapterId,
        "email",
      );
      if (!row) throw Error("Missing credential");
      return row.envelope;
    };
    expect(current.openAdapter(await read(), context).ok).toBe(false);

    expect(
      await database.resealAdapterCredential(f.db, actor, both, { secretId }),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    const rotate = () =>
      database.resealAdapterCredential(f.db, f.human, both, { secretId });
    const results = await Promise.all([rotate(), rotate()]);
    expect(
      results.map((r) => (r.ok ? r.value.keyId : r.error._tag)).sort(),
    ).toEqual(["Conflict", "k2"]);
    expect(must(current.openAdapter(await read(), context))).toEqual(plain);
    await f.admin`update private.adapter_credentials set revoked_at=now() where id=${secretId}`;
    expect(await rotate()).toMatchObject({
      ok: false,
      error: { _tag: "SecretUnavailable" },
    });
  }));
