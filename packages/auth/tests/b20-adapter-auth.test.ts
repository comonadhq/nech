import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  type AdapterLookupStore,
  type Result,
  authenticateAdapterSender,
  authorizeWorkerAdapterDelivery,
  toRlsBinding,
  isVerifiedPrincipal,
  parseAdapterBindingId,
  parseAdapterId,
  parseAdapterDeliveryId,
  parseWorkspaceId,
  parseConnectionId,
  parseConnectionSecretId,
  createSecretCipher,
} from "../src";
function unwrap<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}
test("[control:b20-adapter-principal] limits sealed authority and separates adapter and connection ciphertext", async () => {
  const adapterId = unwrap(parseAdapterId(randomUUID())),
    workspaceId = unwrap(parseWorkspaceId(randomUUID())),
    adapterDeliveryId = unwrap(parseAdapterDeliveryId(randomUUID()));
  const row = {
    workspaceId,
    participantId: randomUUID(),
    bindingId: unwrap(parseAdapterBindingId(randomUUID())),
    userId: randomUUID(),
  };
  const store: AdapterLookupStore = {
    async resolveAdapterSender() {
      return { ok: true, value: row };
    },
    async lookupAdapterDeliveryForWorker() {
      return { ok: true, value: { workspaceId, adapterDeliveryId } };
    },
  };
  const human = unwrap(
    await authenticateAdapterSender(store, adapterId, {
      kind: "email",
      email: "ada@example.org",
    }),
  );
  expect(human.scopes).toEqual([
    "messages:read",
    "messages:send",
    "approvals:read",
    "approvals:write",
  ]);
  expect(human.authMode).toBe("adapter");
  expect(human.bindingId).toBe(row.bindingId);
  expect(human.jwtExpiresAt).toBeUndefined();
  const worker = unwrap(
    await authorizeWorkerAdapterDelivery(store, workspaceId, adapterDeliveryId),
  );
  expect(worker.task).toBe("deliver-adapter");
  for (const principal of [human, worker]) {
    expect(isVerifiedPrincipal(principal)).toBe(true);
    expect(isVerifiedPrincipal({ ...principal })).toBe(false);
    expect(Object.keys(toRlsBinding(principal))).toHaveLength(17);
  }
  expect(toRlsBinding(human).authMode).toBe("adapter");
  expect(toRlsBinding(worker).adapterDeliveryId).toBe(adapterDeliveryId);
  expect(
    (
      await authorizeWorkerAdapterDelivery(
        store,
        workspaceId,
        unwrap(parseAdapterDeliveryId(randomUUID())),
      )
    ).ok,
  ).toBe(false);
  const cipher = createSecretCipher({
    activeKeyId: "v1",
    keys: new Map([["v1", Buffer.alloc(32, 1)]]),
  });
  const secretId = unwrap(parseConnectionSecretId(randomUUID()));
  const context = {
    adapterId,
    workspaceId,
    secretId,
    purpose: "reply_token_key",
  } as const;
  const connection = {
    workspaceId,
    secretId,
    connectionId: unwrap(parseConnectionId(adapterId)),
    purpose: "outbound_sign",
  } as const;
  const bytes = Buffer.alloc(32, 4);
  const sealed = unwrap(cipher.sealAdapter(bytes, context));
  const rotating = createSecretCipher({
    activeKeyId: "k2",
    keys: new Map([
      ["k1", Buffer.alloc(32, 1)],
      ["k2", Buffer.alloc(32, 2)],
    ]),
  });
  const old = unwrap(rotating.sealAdapter(bytes, { ...context, keyId: "k1" }));
  const fresh = unwrap(rotating.resealAdapter(old, context));
  expect(fresh.keyId).toBe("k2");
  expect(unwrap(rotating.openAdapter(fresh, context))).toEqual(bytes);
  expect(
    rotating.resealAdapter(old, { ...context, secretId: randomUUID() }).ok,
  ).toBe(false);
  expect(unwrap(cipher.openAdapter(sealed, context))).toEqual(bytes);
  expect(
    cipher.openAdapter(sealed, { ...context, purpose: "telegram_bot_token" })
      .ok,
  ).toBe(false);
  expect(
    cipher.openAdapter(sealed, { ...context, secretId: randomUUID() }).ok,
  ).toBe(false);
  expect(cipher.open(sealed, connection).ok).toBe(false);
  expect(
    cipher.openAdapter(unwrap(cipher.seal(bytes, connection)), context).ok,
  ).toBe(false);
});
