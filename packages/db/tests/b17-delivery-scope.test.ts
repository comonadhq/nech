import {
  authorizeWorkerOutbox,
  parseDeliveryId,
  parseOutboxId,
  parseConnectionId,
} from "@nech/auth";
import { WORKER_RUNTIME_URL } from "./test-env";
import { expect, test } from "bun:test";
import {
  createConnection,
  getWorkspaceConnection,
  listWorkspaceConnections,
  updateConnectionDestination,
  revokeConnection,
  setConnectionPayloadModeInTx,
  withRlsTransaction,
  createRlsDb,
  createPgCredentialLookupStore,
  loadDeliveryPayload,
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

test("admins need a destination and only the contact can replace or remove it", () =>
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
      await f.enableAllMessages();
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

test("[control:b17-pointer-projection] contact pointers decode as typed rows and inactive loads expose only ids", () =>
  fixture(async (f) => {
    await f.enableAllMessages();
    const c = await f.joinContact();
    const h = hook();
    must(await f.run((tx) => setContactWebhookInTx(tx, h), c.principal));
    const msg = await f.post();
    const lease = await claim(f, msg.outbox);
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      const principal = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(worker),
          f.ws,
          must(parseOutboxId(msg.outbox)),
        ),
      );
      const deliveryId = must(parseDeliveryId(lease.delivery_id));
      const load = async () =>
        must(
          await loadDeliveryPayload(
            worker,
            principal,
            deliveryId,
            BigInt(lease.lease_token),
          ),
        );
      const ids = {
        deliveryId,
        connectionId: h.connectionId,
        recipientParticipantId: c.participantId,
        conversationId: f.conv,
      };
      const active = await load();
      expect(active).toMatchObject({
        mode: "pointer",
        record: {
          ...ids,
          targetActive: true,
          destinationUrl: h.destinationUrl,
        },
      });
      if (active?.mode !== "pointer") throw new Error("no pointer");
      expect(active.record.envelopes.map((e) => e.secretId)).toEqual([
        h.secretId,
      ]);
      expect(active.record.pointer).toEqual({
        deliveryId,
        workspaceId: f.ws,
        conversationId: f.conv,
        messageId: msg.id,
        sequence: BigInt(msg.sequence),
        threadRootMessageId: null,
        postedAt: expect.any(Date),
      });
      const otherWorkerConversation = await f.channel();
      const other = await f.post(null, otherWorkerConversation);
      const otherWorker = must(
        await authorizeWorkerOutbox(
          createPgCredentialLookupStore(worker),
          f.ws,
          must(parseOutboxId(other.outbox)),
        ),
      );
      const byConversation = await f.admin.begin(async (tx) => {
        await tx`set local role nech_delivery_writer`;
        return tx`select private.load_pointer_wake_in_tx(${f.ws},${f.conv},${other.id}) as pointer`;
      });
      expect(byConversation).toHaveLength(0);
      await f.admin`update public.deliveries set outbox_id=${other.outbox},message_id=${other.id} where id=${deliveryId}`;
      expect(
        must(
          await loadDeliveryPayload(
            worker,
            otherWorker,
            deliveryId,
            BigInt(lease.lease_token),
          ),
        ),
      ).toEqual({
        mode: "inactive",
        record: { ...ids, conversationId: otherWorkerConversation },
      });
      await f.admin`update public.deliveries set outbox_id=${msg.outbox},message_id=${msg.id} where id=${deliveryId}`;
      expect(await load()).toEqual(active);
      must(await f.run((tx) => revokeContactInTx(tx, c.id, null)));
      expect(await load()).toEqual({ mode: "inactive", record: ids });
    } finally {
      await worker.close();
    }
  }));

test("[control:b17-contact-webhook-connection] connection adapters keep contact ownership and allow internal destination and mode changes", () =>
  fixture(async (f) => {
    const contact = await f.joinContact();
    const h = hook();
    const target = {
      participant: { mode: "existing", participantId: contact.participantId },
      transport: "webhook",
      provider: "hook",
    } as const;
    for (const missing of [
      {},
      { destinationUrl: null, destinationHost: null },
    ]) {
      expect(
        await createConnection(f.db, f.human, { ...target, ...missing }),
      ).toEqual({
        ok: false,
        error: { _tag: "InvalidInput", reason: "destination_required" },
      });
    }
    expect(must(await listWorkspaceConnections(f.db, f.human))).toHaveLength(0);
    const destination = {
      destinationUrl: h.destinationUrl,
      destinationHost: h.destinationHost,
    };
    const external = must(
      await createConnection(f.db, f.human, { ...target, ...destination }),
    );
    const internal = must(
      await createConnection(f.db, f.human, {
        ...target,
        ...destination,
        participant: {
          mode: "create",
          displayName: "Internal",
          participantKind: "agent",
        },
        deliveryPayloadMode: "pointer",
      }),
    );
    for (const created of [external, internal]) {
      const connectionId = created.connectionId;
      const isContact = created === external;
      const expected = {
        connectionId,
        participantKind: isContact ? "external_contact" : "agent",
        contactId: isContact ? contact.id : null,
        payloadMode: "pointer",
        status: "active",
      };
      expect(created).toMatchObject(expected);
      const detail = async () =>
        must(await getWorkspaceConnection(f.db, f.human, connectionId));
      const list = async () =>
        must(await listWorkspaceConnections(f.db, f.human)).find(
          (c) => c.connectionId === connectionId,
        );
      expect(await detail()).toMatchObject(expected);
      expect(await list()).toEqual(await detail());
      const mode = await withRlsTransaction(f.db, f.human, (tx) =>
        setConnectionPayloadModeInTx(tx, f.human, {
          connectionId,
          payloadMode: "full",
        }),
      );
      if (isContact)
        expect(mode).toEqual({
          ok: false,
          error: { _tag: "Conflict", reason: "contact_webhook_pointer_only" },
        });
      else expect(must(mode)).toBe("updated");
      for (const url of [h.destinationUrl + "/new", null]) {
        const update = await updateConnectionDestination(f.db, f.human, {
          connectionId,
          destinationUrl: url,
          destinationHost: url === null ? null : h.destinationHost,
        });
        if (isContact)
          expect(update).toEqual({
            ok: false,
            error: {
              _tag: "ContactWebhookManagedByContact",
              reason: "contact_webhook_managed_by_contact",
            },
          });
        else expect(must(update).destinationUrl).toBe(url);
        expect(await detail()).toMatchObject({
          destinationUrl: isContact ? h.destinationUrl : url,
          payloadMode: isContact ? "pointer" : "full",
        });
      }
      must(await revokeConnection(f.db, f.human, { connectionId }));
      expect(await list()).toEqual(await detail());
      expect(await detail()).toMatchObject({
        ...expected,
        status: "revoked",
        payloadMode: isContact ? "pointer" : "full",
      });
    }
  }));

test("internal connections load full messages by default and opt into pointer delivery", () =>
  fixture(async (f) => {
    await f.enableAllMessages();
    const h = hook();
    const internal = must(
      await createConnection(f.db, f.human, {
        participant: {
          mode: "create",
          displayName: "Internal",
          participantKind: "agent",
        },
        transport: "webhook",
        provider: "internal",
        destinationUrl: h.destinationUrl,
        destinationHost: h.destinationHost,
      }),
    );
    const { connectionId, participantId } = internal;
    expect(internal.payloadMode).toBe("full");
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.conv},${participantId},'member')`;
    await f.admin`insert into private.connection_secrets(workspace_id,connection_id,purpose,version,key_id,iv,ciphertext,auth_tag) values (${f.ws},${connectionId},'outbound_sign',1,'fixture',${h.iv},${h.ciphertext},${h.authTag})`;
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      for (const mode of ["full", "pointer"] as const) {
        if (mode === "pointer")
          must(
            await withRlsTransaction(f.db, f.human, (tx) =>
              setConnectionPayloadModeInTx(tx, f.human, {
                connectionId,
                payloadMode: mode,
              }),
            ),
          );
        const msg = await f.post();
        const principal = must(
          await authorizeWorkerOutbox(
            createPgCredentialLookupStore(worker),
            f.ws,
            must(parseOutboxId(msg.outbox)),
          ),
        );
        const lease = await claim(f, msg.outbox);
        const deliveryId = must(parseDeliveryId(lease.delivery_id));
        const loaded = must(
          await loadDeliveryPayload(
            worker,
            principal,
            deliveryId,
            BigInt(lease.lease_token),
          ),
        );
        expect(loaded).toMatchObject({
          mode,
          record: {
            deliveryId,
            connectionId,
            recipientParticipantId: participantId,
            targetActive: true,
            conversationId: f.conv,
            destinationUrl: h.destinationUrl,
          },
        });
        if (loaded?.mode === "pointer")
          expect(loaded.record.pointer.messageId).toBe(msg.id);
        else if (loaded?.mode === "full")
          expect(loaded.record.rawMessage.blocks).toEqual([
            { type: "text", text: "history fixture" },
          ]);
      }
    } finally {
      await worker.close();
    }
  }));

test("a concurrent redrive that loses its only candidate still reports the remaining dead letter", () =>
  fixture(async (f) => {
    await f.enableAllMessages();
    const c = await f.joinContact(),
      h = hook();
    must(await f.run((tx) => setContactWebhookInTx(tx, h), c.principal));
    async function deadLetter() {
      const posted = await f.post();
      const lease = await claim(f, posted.outbox);
      expect(lease.outcome).toBe("claimed");
      await f.admin`update public.deliveries set status='dead_letter',lease_expires_at=null,dead_letter_reason='HTTP_4XX',updated_at=clock_timestamp() where id=${lease.delivery_id}`;
      return lease.delivery_id;
    }
    const firstId = await deadLetter(),
      secondId = await deadLetter();
    const redrive = () =>
      f.tenant(async (tx) =>
        first(
          await tx`select outcome,redriven,has_more from private.redrive_deliveries_in_tx(null,${h.connectionId},1)`,
        ),
      );
    let concurrent: ReturnType<typeof redrive> | undefined;
    await f.tenant(async (tx) => {
      const winner = first(
        await tx`select outcome,redriven,has_more,pg_backend_pid() as pid from private.redrive_deliveries_in_tx(null,${h.connectionId},1)`,
      );
      expect(winner).toMatchObject({
        outcome: "ok",
        redriven: [{ deliveryId: firstId }],
        has_more: true,
      });
      concurrent = redrive();
      const deadline = performance.now() + 2000;
      while (performance.now() < deadline) {
        if (
          first(
            await f.admin`select exists(select 1 from pg_stat_activity where ${winner.pid}::integer=any(pg_blocking_pids(pid)) and query like '%redrive_deliveries_in_tx%') as blocked`,
          ).blocked
        )
          return;
      }
      throw new Error("second batch did not wait for the first redrive");
    });
    expect(await concurrent).toEqual({
      outcome: "ok",
      redriven: [],
      has_more: true,
    });
    expect(await redrive()).toMatchObject({
      outcome: "ok",
      redriven: [{ deliveryId: secondId }],
      has_more: false,
    });
  }));
