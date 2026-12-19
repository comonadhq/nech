import { expect, test } from "bun:test";
import { parseListConnectionsResponse } from "../src/lib/connections-model";

test("[control:b17-web-connections-parse] admin list and selected details keep contact webhook identity and mode", () => {
  const contact = {
    connectionId: crypto.randomUUID(),
    workspaceId: crypto.randomUUID(),
    participantId: crypto.randomUUID(),
    participantDisplayName: "Support",
    participantKind: "external_contact",
    ownerParticipantId: null,
    contactId: crypto.randomUUID(),
    payloadMode: "pointer",
    transport: "webhook",
    provider: "custom",
    status: "active",
    destinationUrl: "https://hooks.acme-agent.dev/nech",
    activeInboundSecretCount: 0,
    activeOutboundSecretCount: 1,
    createdAt: "2026-12-14T01:00:00Z",
    updatedAt: "2026-12-14T01:00:00Z",
    revokedAt: null,
    revokeReason: null,
  } as const;
  const internal = {
    ...contact,
    participantKind: "agent",
    contactId: null,
    payloadMode: "full",
  } as const;
  const list = { connections: [contact, internal] };
  expect(parseListConnectionsResponse(list)).toEqual(list);
  for (const invalid of [
    { contactId: 3 },
    { payloadMode: "partial" },
    { participantKind: "other" },
  ]) {
    expect(
      parseListConnectionsResponse({
        connections: [{ ...contact, ...invalid }],
      }),
    ).toBeUndefined();
  }
});
