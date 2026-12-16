import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { authenticateHumanJwt } from "@nech/auth";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  createPgCredentialLookupStore,
  listAdapterBindings,
  withRlsTransaction,
} from "../src";
import { fixture, must } from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

test("[control:b21-binding-fields] members see only their bindings and unsafe identifiers fail the entire read", () =>
  fixture(async (f) => {
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    try {
      async function member() {
        const user = randomUUID();
        await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${randomUUID()},${f.ws},'human','member',${user},'Member')`;
        return must(
          await authenticateHumanJwt(
            createTestHumanJwtVerifier(),
            createPgCredentialLookupStore(f.db),
            signHumanTestJwt(user, 3600),
            f.ws,
          ),
        );
      }
      const actor = await member(),
        other = await member();
      const adapterId = randomUUID(),
        bindingId = randomUUID(),
        verifiedAt = "2026-01-02T00:00:00.000Z";
      await f.admin`insert into public.adapters(id,workspace_id,kind,display_name,telegram_bot_username,created_by_participant_id,updated_by_participant_id)
values(${adapterId},${f.ws},'telegram','Notifications','notify_bot',${f.owner},${f.owner})`;
      await f.admin`insert into public.adapter_bindings(id,workspace_id,adapter_id,participant_id,kind,telegram_user_id,telegram_chat_id,verified_at)
values(${bindingId},${f.ws},${adapterId},${actor.participantId},'telegram',123,123,${verifiedAt}),(${randomUUID()},${f.ws},${adapterId},${f.owner},'telegram',456,456,${verifiedAt})`;
      const row = {
        bindingId,
        adapterId,
        participantId: actor.participantId,
        kind: "telegram",
        status: "active",
        emailAddress: null,
        telegramUserId: 123,
        verifiedAt,
        revokedAt: null,
      };
      expect(must(await runtime.runListMyAdapterBindings(actor, {}))).toEqual({
        bindings: [row],
      });
      const all = must(
        await runtime.runListAdapterBindings(f.human, { adapterId }),
      ).bindings;
      expect(all).toHaveLength(2);
      expect(all).toContainEqual(row);
      expect(
        must(
          await withRlsTransaction(f.db, other, async (tx) => ({
            ok: true,
            value: await listAdapterBindings(tx, adapterId),
          })),
        ),
      ).toEqual([]);
      must(await runtime.runRevokeMyAdapterBinding(actor, { bindingId }));
      const [revoked] = must(
        await runtime.runListMyAdapterBindings(actor, {}),
      ).bindings;
      if (typeof revoked?.revokedAt !== "string")
        throw Error("Missing revocation time");
      expect(revoked).toEqual({
        ...row,
        status: "revoked",
        revokedAt: new Date(revoked.revokedAt).toISOString(),
      });
      expect([
        ...(await f.admin`select has_table_privilege('nech_tenant','private.adapter_credentials','select') as allowed`),
      ]).toEqual([{ allowed: false }]);
      await f.admin`update public.adapter_bindings set telegram_user_id=9007199254740992 where id=${bindingId}`;
      for (const result of [
        await runtime.runListMyAdapterBindings(actor, {}),
        await runtime.runListAdapterBindings(f.human, { adapterId }),
      ]) {
        if (result.ok || result.error._tag !== "StorageUnavailable")
          throw Error("Unsafe binding accepted");
        expect([result.error._tag, result.error.reason]).toEqual([
          "StorageUnavailable",
          "adapter binding id out of range",
        ]);
      }
    } finally {
      await runtime.dispose();
    }
  }));
