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
import {
  createRequest,
  parameterHash,
  requestApproval,
} from "./b19-approvals-sql.test";
import {
  setAdapter,
  bindMyEmailAdapter,
  claimAdapterReplayInTx,
  revokeAdapterBinding,
  setAdapterCredential,
} from "../src/adapters";
import { appendMessage } from "../src/messaging";
import { decideApprovalInTx, withApprovalTransaction } from "../src/approvals";
import { createPgAdapterLookupStore, withRlsTransaction } from "../src/rls";
import { saveTelegramBot } from "./support/adapter-secrets";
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
      await setAdapterCredential(
        tx,
        a.adapterId,
        "resend_api_key",
        randomUUID(),
        {
          keyId: "test",
          iv: Buffer.alloc(12),
          ciphertext: Buffer.alloc(32),
          authTag: Buffer.alloc(16),
        },
      );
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
    const bot = { account: "111", username: "notify_bot" };
    expect(
      (await f.tenant((tx) => saveTelegramBot(tx, adapter, bot))).outcome,
    ).toBe("ok");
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
      purpose: "reply_token_key",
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

test("Adapter decisions work on linked request, handoff, and artefact approvals without granting read scopes", () =>
  fixture(async (f) => {
    const { adapterId, actor } = await boundAdapter(f);
    const { principal } = await f.joinContact();
    const req = await createRequest(f, principal);
    if (!req.request_id) throw Error(req.outcome);
    const handoff = await f.tenant(
      async (tx) =>
        (
          await tx<
            { outcome: string; handoff_id: string | null }[]
          >`select outcome,handoff_id from private.create_handoff_in_tx(${f.conv},${f.owner},null,'Title','Plan','Summary','Result','[]','[]','[]','[]','[]'::jsonb,${randomUUID()})`
        )[0],
      principal,
    );
    if (!handoff?.handoff_id) throw Error(handoff?.outcome ?? "no handoff");
    const artefactHash = "a".repeat(64);
    const publish = async () => {
      const row = await f.tenant(
        async (tx) =>
          (
            await tx<
              {
                outcome: string;
                artefact_id: string | null;
                version_id: string | null;
              }[]
            >`select outcome,artefact_id,version_id from private.publish_artefact_version_in_tx(${randomUUID()},${randomUUID()},true,${f.conv},null,null,'Report',null,'report.txt','text/plain','text/plain',1,${artefactHash},${randomUUID()})`
          )[0],
        principal,
      );
      if (!row?.artefact_id || !row.version_id)
        throw Error(row?.outcome ?? "no artefact");
      await f.admin`update public.artefact_versions set scan_status='clean',scanned_at=now(),detected_mime_type='text/plain' where id=${row.version_id}`;
      return { artefactId: row.artefact_id, versionId: row.version_id };
    };
    const visibleArtefact = await publish();
    const askLinked = (
      artefactVersionId: string | null,
      artefactSha256: string | null,
      requestId: string | null,
      handoffId: string | null,
    ) =>
      f.tenant(async (tx) => {
        const [row] = await tx<
          { outcome: string; approval_id: string | null }[]
        >`select outcome,approval_id from private.request_approval_in_tx(
          ${f.conv},${f.owner},'publish','{}',${parameterHash},'Review','Publish',${randomUUID()},${artefactVersionId},${artefactSha256},${requestId},${handoffId},null)`;
        if (!row?.approval_id) throw Error(row?.outcome ?? "no approval");
        return row.approval_id;
      }, principal);
    const reqApproval = await askLinked(null, null, req.request_id, null);
    const handoffApproval = await askLinked(
      null,
      null,
      null,
      handoff.handoff_id,
    );
    const visibleArtefactApproval = await askLinked(
      visibleArtefact.versionId,
      artefactHash,
      null,
      null,
    );
    const decideLinked = (approvalId: string, eventId: string) =>
      withApprovalTransaction(f.db, actor, (tx) =>
        decideApprovalInTx(tx, {
          approvalId,
          decision: "approve",
          idempotencyKey: randomUUID(),
          adapterEvent: {
            adapterId,
            bindingId: actor.bindingId,
            eventId,
          },
        }),
      );
    const [r1, r2, r3] = await Promise.all([
      decideLinked(reqApproval, "linked-req"),
      decideLinked(handoffApproval, "linked-handoff"),
      decideLinked(visibleArtefactApproval, "linked-artefact"),
    ]);
    expect([r1.ok, r2.ok, r3.ok]).toEqual([true, true, true]);
    const scopesAndReads = await f.tenant(async (tx) => {
      await tx`select set_config('nech.auth_mode','adapter',true)`;
      return (
        await tx<
          {
            req_scope: boolean;
            ho_scope: boolean;
            art_scope: boolean;
            reqs: number;
            hos: number;
            arts: number;
          }[]
        >`select
            private.has_scope('requests:read') as req_scope,
            private.has_scope('handoffs:read') as ho_scope,
            private.has_scope('artefacts:read') as art_scope,
            (select count(*)::int from public.requests) as reqs,
            (select count(*)::int from public.handoffs) as hos,
            (select count(*)::int from public.artefacts) as arts`
      )[0];
    });
    expect(scopesAndReads).toEqual({
      req_scope: false,
      ho_scope: false,
      art_scope: false,
      reqs: 0,
      hos: 0,
      arts: 0,
    });
  }));
