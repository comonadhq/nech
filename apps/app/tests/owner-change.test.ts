import { expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  ParticipantProfileDto,
} from "@nech/contracts";
import * as profileRoute from "../src/app/api/workspaces/[workspaceSlug]/participants/[participantId]/route";
import {
  describeUnsentOwnerMessages,
  previewOwnerChange,
} from "../src/components/agents/agents-model";
import { describeEndedAccess } from "../src/lib/connection-access-model";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as routes from "../src/lib/route-helpers";

const ALICE = {
  participantId: "11111111-1111-4111-8111-111111111111",
  displayName: "Alice Admin",
};
const BOB = {
  participantId: "22222222-2222-4222-8222-222222222222",
  displayName: "Bob",
};
const CARA = {
  participantId: "33333333-3333-4333-8333-333333333333",
  displayName: "Cara",
};
const CODEX: ParticipantProfileDto = {
  participantId: "44444444-4444-4444-8444-444444444444",
  handle: "codex",
  displayName: "Codex_1",
  kind: "agent",
  role: "member",
  ownerParticipantId: BOB.participantId,
  description: null,
  capabilities: [],
  knowledgeDomains: [],
  profileRevision: 3,
  active: true,
};
const people = [ALICE, BOB, CARA];

test("[control:owner-change-preview] the preview names the receivers and shows the same text as the Message", () => {
  const preview = (
    profile: ParticipantProfileDto,
    nextOwnerId: string | null,
  ) => previewOwnerChange({ viewer: ALICE, profile, nextOwnerId, people });

  expect(preview(CODEX, BOB.participantId)).toBeNull();
  expect(preview({ ...CODEX, kind: "service" }, CARA.participantId)).toBeNull();
  expect(preview(CODEX, CARA.participantId)).toEqual({
    agentName: "Codex_1",
    nextOwnerName: "Cara",
    messages: [
      {
        recipientName: "Bob",
        text: "Nech sends this message for Alice Admin, who changed the owner of your AI Codex_1. The new owner is Cara. All access of Codex_1 ended, also the access that you made. The new owner can read the Conversations of Codex_1, also the Messages from before this change.",
      },
      {
        recipientName: "Cara",
        text: "Nech sends this message for Alice Admin, who made you the owner of the AI Codex_1. You can read the Conversations of Codex_1, also the Messages from before this change. All access from before ended. To use Codex_1, open Connections and connect it again.",
      },
    ],
  });
  expect(
    preview({ ...CODEX, ownerParticipantId: ALICE.participantId }, null),
  ).toEqual({ agentName: "Codex_1", nextOwnerName: null, messages: [] });
});

async function save(ownerChange: unknown) {
  const context = spyOn(
    routes,
    "resolveWorkspaceAdminRouteContext",
  ).mockResolvedValue({
    ok: true,
    accessToken: "token",
    workspaceId: "55555555-5555-4555-8555-555555555555",
    participantId: ALICE.participantId,
    role: "admin",
  });
  const write = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      participant: CODEX,
      ...(ownerChange ? { ownerChange } : {}),
    }),
  );
  try {
    const response = await profileRoute.PATCH(
      new NextRequest(
        `${getCanonicalWebOrigin()}/api/workspaces/acme/participants/${CODEX.participantId}`,
        {
          method: "PATCH",
          headers: {
            origin: getCanonicalWebOrigin(),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            expectedRevision: 2,
            ownerParticipantId: BOB.participantId,
          }),
        },
      ),
      {
        params: Promise.resolve({
          workspaceSlug: "acme",
          participantId: CODEX.participantId,
        }),
      },
    );
    return { status: response.status, body: await response.json() };
  } finally {
    context.mockRestore();
    write.mockRestore();
  }
}

test("[control:owner-change-old-tab] an open page of the last release still reads the answer, and a missing Message reaches the new page", async () => {
  const message = (sent: boolean) => ({
    recipientParticipantId: BOB.participantId,
    text: "text",
    sent,
  });
  const saved = { status: 200, body: { participant: CODEX } };
  expect(await save(undefined)).toEqual(saved);
  expect(await save({ accessEnded: true, messages: [message(true)] })).toEqual(
    saved,
  );
  expect(
    await save({
      accessEnded: true,
      messages: [message(true), message(false)],
    }),
  ).toEqual({
    status: 200,
    body: { participant: CODEX, unsentOwnerMessages: [BOB.participantId] },
  });
  expect(describeUnsentOwnerMessages([BOB.participantId], people)).toBe(
    "The owner changed, but Nech did not send the message to Bob. Tell them yourself.",
  );
  expect(describeUnsentOwnerMessages([], people)).toBe("");
});

const CONNECTION: ConnectionSummaryDto = {
  connectionId: "66666666-6666-4666-8666-666666666666",
  workspaceId: "55555555-5555-4555-8555-555555555555",
  participantId: CODEX.participantId,
  participantDisplayName: "Codex_1",
  participantKind: "agent",
  ownerParticipantId: BOB.participantId,
  transport: "mcp",
  provider: "codex",
  status: "active",
  destinationUrl: null,
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
  revokedAt: null,
  revokeReason: "agent_owner_changed",
};
const ENDED: CredentialSummaryDto = {
  credentialId: "77777777-7777-4777-8777-777777777777",
  connectionId: CONNECTION.connectionId,
  participantId: CODEX.participantId,
  workspaceId: CONNECTION.workspaceId,
  tokenPrefix: "nech_mcp_",
  tokenHint: "hint",
  scopes: ["messages:read"],
  createdAt: "2026-12-24T10:00:00.000Z",
  expiresAt: null,
  revokedAt: "2026-12-24T11:00:00.000Z",
  revokeReason: "agent_owner_changed",
  rotatedAt: null,
  rotatedFromCredentialId: null,
};
const NEW: CredentialSummaryDto = {
  ...ENDED,
  credentialId: "88888888-8888-4888-8888-888888888888",
  createdAt: "2026-12-24T12:00:00.000Z",
  revokedAt: null,
  revokeReason: null,
};

test("[control:access-ended-note] the page says why an AI stopped until its owner connects it again", () => {
  const changed =
    "All access of this AI ended when its owner changed. The owner must connect it again.";
  const foreign =
    "An access of this AI ended, because a different person made it. Only the owner of an AI can give it access. If the AI stopped, the owner must connect it again.";
  expect(describeEndedAccess(CONNECTION, [ENDED])).toBe(changed);
  expect(
    describeEndedAccess(
      { ...CONNECTION, revokeReason: "made_by_different_person" },
      [{ ...ENDED, revokeReason: "made_by_different_person" }],
    ),
  ).toBe(foreign);
  expect(describeEndedAccess(CONNECTION, [NEW, ENDED])).toBeNull();
  expect(describeEndedAccess(CONNECTION, [])).toBeNull();
  expect(
    describeEndedAccess({ ...CONNECTION, revokeReason: null }, [ENDED]),
  ).toBeNull();
  expect(
    describeEndedAccess({ ...CONNECTION, status: "revoked" }, [ENDED]),
  ).toBeNull();

  const webhook = { ...CONNECTION, transport: "webhook" } as const;
  expect(describeEndedAccess(webhook, [])).toBe(changed);
  expect(describeEndedAccess(webhook, [NEW])).toBe(changed);
  expect(
    describeEndedAccess(
      {
        ...webhook,
        destinationUrl: "https://hooks.partner-company.com/in",
        activeOutboundSecretCount: 1,
      },
      [NEW],
    ),
  ).toBeNull();
});
