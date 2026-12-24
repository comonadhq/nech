import { describe, expect, test } from "bun:test";
import type { ConnectionSummaryDto, DeliverySummaryDto } from "@nech/contracts";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement } from "react";
import { DeliveriesTabPanel } from "../src/components/connections/deliveries-tab-panel";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import { shouldDismissCreatedGuide } from "../src/lib/agent-onboarding-model";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { renderPage } from "./render-page";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const PEOPLE = [{ participantId: BOB, displayName: "Bob Member" }];
const ADDRESS = "https://hooks.partner-company.com/in";

const CONNECTION: ConnectionSummaryDto = {
  connectionId: "33333333-3333-4333-8333-333333333333",
  workspaceId: "44444444-4444-4444-8444-444444444444",
  participantId: "55555555-5555-4555-8555-555555555555",
  participantDisplayName: "Codex",
  participantKind: "agent",
  ownerParticipantId: ADMIN,
  transport: "webhook",
  provider: "codex",
  status: "active",
  destinationUrl: ADDRESS,
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 1,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
  revokedAt: null,
  revokeReason: null,
};

const DELIVERY: DeliverySummaryDto = {
  id: "66666666-6666-4666-8666-666666666666",
  connectionId: CONNECTION.connectionId,
  recipientParticipantId: CONNECTION.participantId,
  conversationId: "77777777-7777-4777-8777-777777777777",
  messageId: "88888888-8888-4888-8888-888888888888",
  outboxId: "99999999-9999-4999-8999-999999999999",
  status: "dead_letter",
  attempts: 3,
  nextAttemptAt: "2026-12-24T10:05:00.000Z",
  expiresAt: "2026-12-25T10:00:00.000Z",
  lastFailureCode: "HTTP_5XX",
  deadLetterReason: "MAX_ATTEMPTS",
  redriveGeneration: 0,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
};

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function connectionPage(
  connection: Partial<ConnectionSummaryDto>,
  page: typeof ConnectionsAdminClient = ConnectionsAdminClient,
  viewerParticipantId = ADMIN,
): string {
  const html = renderPage(
    createElement(
      NuqsTestingAdapter,
      null,
      createElement(page, {
        workspaceSlug: "acme",
        viewerParticipantId,
        people: PEOPLE,
        initialConnections: [{ ...CONNECTION, ...connection }],
      }),
    ),
  );
  return textOf(
    html.slice(html.search(/Workspace connections|Registered agents/)),
  );
}

function deliveriesPage(
  connection: Partial<ConnectionSummaryDto> | "not loaded",
  role: "admin" | "member" = "admin",
): string {
  const loaded =
    connection === "not loaded" ? null : { ...CONNECTION, ...connection };
  return textOf(
    renderPage(
      createElement(DeliveriesTabPanel, {
        viewer: { participantId: ADMIN, role },
        people: PEOPLE,
        connections: loaded === null ? [] : [loaded],
        connectionById: new Map(
          loaded === null ? [] : [[loaded.connectionId, loaded]],
        ),
        filteredBatchConnection: loaded,
        deliveryStatusFilter: "dead_letter",
        deliveryConnectionFilter: loaded?.connectionId ?? "all",
        onStatusFilterChange: () => {},
        onConnectionFilterChange: () => {},
        deliveries: [DELIVERY],
        loadingDeliveries: false,
        deliveriesHasMore: false,
        deliveriesError: null,
        redriveSummary: null,
        redrivingKey: null,
        onReload: () => {},
        onLoadMore: () => {},
        onRedriveSingle: async () => {},
        onRedriveBatch: async () => {},
      }),
    ),
  );
}

const GIVES_ACCESS = [
  "Add another connection",
  "Mint recommended PAT",
  "Save provider",
  "Outbound destination URL",
  "Issue PAT credential",
  "Generate outbound secret",
  "Save inbound secret",
];
const SENDS_AGAIN = ["Batch redrive", "Redrive"];
const shown = (text: string, controls: readonly string[]) =>
  controls.filter((control) => text.includes(control));

describe("the Connections page of an owner or admin", () => {
  test("[control:access-connections-page] the AI of a different person has no control that the server refuses, and the page names who has them", () => {
    const text = connectionPage({ ownerParticipantId: BOB });
    expect(shown(text, GIVES_ACCESS)).toEqual([]);
    expect(text).toContain(
      "This AI belongs to Bob Member. Only Bob Member can make tokens for it, change its webhook or send its deliveries again. You can still revoke its access.",
    );
    expect(text).toContain("Revoke connection");
    expect(text).toContain(ADDRESS);
  });

  test("[control:access-page-no-owner] an AI with no owner says how it gets one", () => {
    const text = connectionPage({ ownerParticipantId: null });
    expect(shown(text, GIVES_ACCESS)).toEqual([]);
    expect(text).toContain(
      "This AI has no owner, so nobody can give access to it. An owner or admin of the Workspace can set one under People and AI. You can still revoke its access.",
    );
  });

  test("[control:access-page-revoked] a revoked Connection of a different person shows no text about access that can still end", () => {
    const text = connectionPage({
      ownerParticipantId: BOB,
      status: "revoked",
      revokedAt: "2026-12-24T11:00:00.000Z",
    });
    expect(text).not.toContain("You can still revoke its access.");
    expect(shown(text, GIVES_ACCESS)).toEqual([]);
  });

  test("[control:access-page-permitted] the own AI and each service keep every control", () => {
    const own = connectionPage({});
    expect(shown(own, GIVES_ACCESS)).toEqual(GIVES_ACCESS);
    const service = connectionPage({
      participantKind: "service",
      ownerParticipantId: BOB,
    });
    expect(shown(service, GIVES_ACCESS)).toEqual(
      GIVES_ACCESS.filter((control) => control !== "Mint recommended PAT"),
    );
    for (const text of [own, service]) {
      expect(text).not.toContain("You can still revoke its access.");
    }
  });

  test("[control:access-page-member] an Agent Owner with the role member has every control on the own AI", () => {
    const text = connectionPage(
      { ownerParticipantId: BOB },
      MemberConnectionsClient,
      BOB,
    );
    expect(shown(text, GIVES_ACCESS)).toEqual(GIVES_ACCESS);
    expect(text).toContain("Revoke connection");
    expect(text).not.toContain("You can still revoke its access.");
  });

  test("[control:access-page-deliveries] only the Agent Owner can send a failed delivery again, and each other person reads who can", () => {
    expect(shown(deliveriesPage({}), SENDS_AGAIN)).toEqual(SENDS_AGAIN);
    const foreign = deliveriesPage({ ownerParticipantId: BOB });
    expect(shown(foreign, SENDS_AGAIN)).toEqual([]);
    expect(foreign).toContain("This AI belongs to Bob Member.");
    expect(foreign).toContain("Only the owner of this AI can send it again.");
  });

  test("[control:access-page-deliveries-states] a failed delivery never names a person who cannot send it again", () => {
    const ownerText = "Only the owner of this AI can send it again.";
    const revoked = deliveriesPage({
      ownerParticipantId: BOB,
      status: "revoked",
    });
    expect(revoked).toContain("Connection is revoked.");
    expect(revoked).not.toContain(ownerText);
    const noOwner = deliveriesPage({ ownerParticipantId: null });
    expect(noOwner).toContain(
      "Nobody can send it again until this AI has an owner.",
    );
    expect(noOwner).not.toContain(ownerText);
    for (const text of [revoked, noOwner]) {
      expect(shown(text, SENDS_AGAIN)).toEqual([]);
    }
  });

  test("[control:access-page-deliveries-unknown] a delivery of a Connection that is not loaded has a button only for a member, who gets own deliveries only", () => {
    const admin = deliveriesPage("not loaded");
    expect(shown(admin, SENDS_AGAIN)).toEqual([]);
    expect(admin).toContain("Select Reload to see whose AI this is.");
    expect(shown(deliveriesPage("not loaded", "member"), SENDS_AGAIN)).toEqual([
      "Redrive",
    ]);
  });

  test("[control:access-page-deliveries-warning] a missing secret gives the instruction only to a person who can set it", () => {
    const instruction = "Generate an outbound signing secret before redriving";
    const missing = { activeOutboundSecretCount: 0 };
    expect(deliveriesPage(missing)).toContain(instruction);
    const foreign = deliveriesPage({ ...missing, ownerParticipantId: BOB });
    expect(foreign).toContain("zero active outbound signing secrets");
    expect(foreign).not.toContain(instruction);
  });

  test("[control:access-page-created-guide] the guide of a new AI closes when the AI gets a different owner", () => {
    const viewer = { participantId: ADMIN, role: "admin" } as const;
    const closes = (connection: Partial<ConnectionSummaryDto>) =>
      shouldDismissCreatedGuide(
        CONNECTION.connectionId,
        [{ ...CONNECTION, ...connection }],
        viewer,
      );
    expect({
      own: closes({}),
      different: closes({ ownerParticipantId: BOB }),
      none: closes({ ownerParticipantId: null }),
      service: closes({ participantKind: "service", ownerParticipantId: BOB }),
      revoked: closes({ status: "revoked" }),
      notLoaded: shouldDismissCreatedGuide(CONNECTION.connectionId, [], viewer),
    }).toEqual({
      own: false,
      different: true,
      none: true,
      service: false,
      revoked: true,
      notLoaded: false,
    });
  });
});
