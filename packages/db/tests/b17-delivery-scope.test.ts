import { parseConnectionId } from "@nech/auth";
import { expect, test } from "bun:test";
import {
  blockContactInTx,
  deleteContactWebhookInTx,
  getContactSelfInTx,
  revokeContactInTx,
  setContactWebhookInTx,
  unblockContactInTx,
} from "@nech/db";
import {
  claim,
  first,
  fixture,
  hook,
  must,
  payload,
} from "./b17-schema-counts.test";

test("[control:b17-delivery-targets] admins need a destination and only the contact can replace or remove it", () =>
  fixture(async (f) => {
    const c = await f.joinContact();
    const h = hook();
    const create = (url: string | null, host: string | null) =>
      f.tenant(async (tx) =>
        first(
          await tx<
            { outcome: string; connection_id: string | null }[]
          >`select outcome,connection_id from private.create_connection_in_tx(${c.participantId},null,null,'webhook','hook',${url},${host})`,
        ),
      );
    expect(await create(null, null)).toEqual({
      outcome: "destination_required",
      connection_id: null,
    });
    expect(
      await f.admin`select id from public.connections where contact_id=${c.id}`,
    ).toHaveLength(0);
    const created = await create(h.destinationUrl, h.destinationHost);
    expect(created.outcome).toBe("ok");
    const id = must(parseConnectionId(created.connection_id ?? ""));
    for (const url of [null, h.destinationUrl + "/new"]) {
      expect(
        await f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.update_connection_destination_in_tx(${id},${url},${url === null ? null : h.destinationHost})`,
            ).outcome,
        ),
      ).toBe("contact_webhook_managed_by_contact");
    }
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.set_connection_payload_mode_in_tx(${id},'full')`,
          ).outcome,
      ),
    ).toBe("contact_webhook_pointer_only");
    const read = async () =>
      must(await f.run(getContactSelfInTx, c.principal)).webhook;
    expect(await read()).toEqual({
      connectionId: id,
      destinationHost: h.destinationHost,
      payloadMode: "pointer",
      status: "active",
    });
    expect(
      must(await f.run((tx) => setContactWebhookInTx(tx, h), c.principal)),
    ).toBe("created");
    expect((await read())?.connectionId).toBe(h.connectionId);
    expect(must(await f.run(deleteContactWebhookInTx, c.principal))).toBe(
      "revoked",
    );
    expect(await read()).toBeNull();
    expect(must(await f.run(deleteContactWebhookInTx, c.principal))).toBe(
      "none",
    );
  }));

for (const loss of [
  "block",
  "revoke",
  "scope",
  "expiry",
  "membership",
] as const) {
  test(`[control:b17-delivery-targets] ${loss} stops expansion, claim, load and both redrive modes`, () =>
    fixture(async (f) => {
      const hidden = await f.post();
      const c = await f.joinContact();
      const h = hook();
      must(await f.run((tx) => setContactWebhookInTx(tx, h), c.principal));
      const expand = (outbox: string) =>
        f.worker(
          outbox,
          async (tx) =>
            first(
              await tx`select target_count from private.expand_outbox_in_tx(${outbox})`,
            ).target_count,
        );
      expect(await expand(hidden.outbox)).toBe(0);
      expect(await expand((await f.post(hidden.id)).outbox)).toBe(0);
      const loaded = await f.post(),
        pending = await f.post(),
        later = await f.post();
      const lease = await claim(f, loaded.outbox);
      expect(lease.outcome).toBe("claimed");
      expect(await payload(f, loaded.outbox, lease)).toMatchObject({
        target_active: true,
        pointer_json: { messageId: loaded.id },
      });
      expect(await expand(pending.outbox)).toBe(1);
      switch (loss) {
        case "block":
          must(await f.run((tx) => blockContactInTx(tx, c.id, null)));
          break;
        case "revoke":
          must(await f.run((tx) => revokeContactInTx(tx, c.id, null)));
          break;
        case "scope":
          await f.admin`update public.contacts set scopes=array['messages:send'] where id=${c.id}`;
          break;
        case "expiry":
          await f.admin`update private.credentials set expires_at=clock_timestamp() where contact_id=${c.id}`;
          break;
        case "membership":
          await f.admin`update public.conversation_members set revoked_at=now(),removal_reason='admin_removed' where participant_id=${c.participantId}`;
          break;
        default: {
          const unhandled: never = loss;
          return unhandled;
        }
      }
      expect(await expand(later.outbox)).toBe(0);
      const rejected = await f.worker(pending.outbox, async (tx) =>
        first(
          await tx<
            {
              outcome: string;
              delivery_id: string;
              dead_letter_reason: string;
            }[]
          >`select outcome,delivery_id,dead_letter_reason from private.claim_delivery_in_tx(${pending.outbox})`,
        ),
      );
      expect(rejected).toMatchObject({
        outcome: "dead_lettered",
        dead_letter_reason: "TARGET_REVOKED",
      });
      expect(await payload(f, loaded.outbox, lease)).toMatchObject({
        target_active: false,
        pointer_json: null,
        message_json: null,
      });
      const redrive = (batch: boolean) =>
        f.tenant(async (tx) =>
          first(
            await tx`select outcome,redriven from private.redrive_deliveries_in_tx(${batch ? null : rejected.delivery_id},${batch ? h.connectionId : null},${batch ? 10 : null})`,
          ),
        );
      for (const batch of [false, true])
        expect(await redrive(batch)).toEqual({
          outcome: "target_inactive",
          redriven: [],
        });
      if (loss === "block") {
        must(await f.run((tx) => unblockContactInTx(tx, c.id)));
        expect(await redrive(true)).toMatchObject({
          outcome: "ok",
          redriven: [{ deliveryId: rejected.delivery_id }],
        });
      }
    }));
}
