import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  generateExternalContactToken,
  generateInvitationToken,
  hashBearerToken,
  parseWorkspaceId,
  type CredentialLookupRow,
  type CredentialLookupStore,
  type ContactBudgetDecision,
} from "../src";

function workspace() {
  const result = parseWorkspaceId(randomUUID());
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
const workspaceId = workspace();
const instant = new Date("2026-12-14T00:00:00Z");
const row: CredentialLookupRow = {
  workspaceId,
  credentialId: randomUUID(),
  participantId: randomUUID(),
  contactId: randomUUID(),
  connectionId: null,
  principalKind: "external-contact",
  scopes: ["messages:read"],
  contactStatus: "blocked",
  expiresAt: new Date(instant.getTime() + 1),
  revokedAt: null,
};
function storeFor(
  credential: CredentialLookupRow | undefined,
  decision: ContactBudgetDecision = { _tag: "Allowed" },
) {
  const calls: unknown[] = [];
  const absent = async () => ({ ok: true as const, value: undefined });
  const store: CredentialLookupStore = {
    async lookupCredentialByHash(hash) {
      calls.push(hash);
      return { ok: true, value: credential };
    },
    async consumeContactBudget(...args) {
      calls.push(args);
      return { ok: true, value: decision };
    },
    lookupHumanParticipant: absent,
    lookupOAuthAccessCredentialByHash: absent,
    lookupOutboxForWorker: absent,
    consumeStreamTicket: absent,
    async listHumanWorkspaces() {
      return { ok: true, value: [] };
    },
  };
  return { store, calls };
}
const missing = {
  ok: false,
  error: { _tag: "Unauthenticated", reason: "credential not found" },
} as const;

test("[control:b17-token-prefix] generated tokens have separate uses and invitations never reach lookup", async () => {
  const invitation = generateInvitationToken();
  const contact = generateExternalContactToken();
  expect(invitation.rawToken).toMatch(/^nech_inv_[A-Za-z0-9_-]{43}$/);
  expect(contact.rawToken).toMatch(/^nech_ext_[A-Za-z0-9_-]{43}$/);
  for (const token of [contact, invitation]) {
    expect(token.tokenHash).toBe(hashBearerToken(token.rawToken));
    expect(token.tokenHint).toBe(token.rawToken.slice(-4));
  }
  const { store, calls } = storeFor(row);
  expect(
    await authenticateBearerToken(
      store,
      invitation.rawToken,
      workspaceId,
      () => instant,
    ),
  ).toEqual(missing);
  expect(calls).toEqual([]);
  expect(
    await authenticateBearerToken(
      store,
      contact.rawToken,
      workspaceId,
      () => instant,
    ),
  ).toEqual({
    ok: false,
    error: { _tag: "ContactInactive", status: "blocked" },
  });
  expect(calls).toEqual([
    contact.tokenHash,
    [workspaceId, row.contactId, "request", instant],
  ]);
});

test("[control:b17-auth-status] credentials take precedence over budget, then status and expiry disclosure", async () => {
  const token = generateExternalContactToken();
  for (const credential of [
    undefined,
    { ...row, revokedAt: instant },
    { ...row, expiresAt: instant },
    {
      ...row,
      workspaceId: workspace(),
      contactStatus: "pending_approval" as const,
    },
  ]) {
    const { store, calls } = storeFor(credential, {
      _tag: "Denied",
      retryAfterMs: 1234,
    });
    expect(
      await authenticateBearerToken(
        store,
        token.rawToken,
        workspaceId,
        () => instant,
      ),
    ).toEqual(missing);
    expect(calls).toEqual([token.tokenHash]);
  }
  for (const status of [
    "pending_approval",
    "blocked",
    "active",
    null,
  ] as const) {
    const credential = { ...row, contactStatus: status };
    const denied = storeFor(credential, { _tag: "Denied", retryAfterMs: 1234 });
    expect(
      await authenticateBearerToken(
        denied.store,
        token.rawToken,
        workspaceId,
        () => instant,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "RateLimited", retryAfterMs: 1234 },
    });
    const { store, calls } = storeFor(credential);
    const result = await authenticateBearerToken(
      store,
      token.rawToken,
      workspaceId,
      () => instant,
    );
    expect(calls).toEqual([
      token.tokenHash,
      [workspaceId, row.contactId, "request", instant],
    ]);
    if (status === "active")
      expect(result).toMatchObject({
        ok: true,
        value: {
          kind: "external-contact",
          credentialExpiresAt: row.expiresAt,
          contactId: row.contactId,
        },
      });
    else if (status === null)
      expect(result).toMatchObject({
        ok: false,
        error: { _tag: "AuthUnavailable" },
      });
    else
      expect(result).toEqual({
        ok: false,
        error: { _tag: "ContactInactive", status },
      });
  }
});
