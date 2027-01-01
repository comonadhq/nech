import { expect, test } from "bun:test";
import {
  AGENT_PRESETS,
  buildChannelIntegrationRules,
  DEFAULT_INTEGRATION_CONFIG,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  defaultAction,
  editProjects,
  integrationClients,
  integrationOutputs,
  integrationRules,
  knownScopes,
  integrationConnection,
} from "../src/lib/integration-builder-model";

const channel = { conversationId: "a", slug: "orders", archivedAt: null };
const other = { conversationId: "b", slug: "offers", archivedAt: null };
const closed = {
  conversationId: "c",
  slug: "closed",
  archivedAt: "2026-12-20T09:00:00Z",
};
const channels = [channel, closed, other];
const agent = {
  participantId: "book",
  kind: "agent",
  displayName: "Bookkeeper",
  handle: "book",
  role: "member",
  primaryProvider: "cursor",
} as const;
const member = {
  ...agent,
  conversationRole: "member",
  workspaceRole: "member",
  primaryProvider: null,
} as const;
const directory: NonNullable<WorkspaceShellParticipantDto["directory"]> = {
  ownerParticipantId: "dana",
  ownerDisplayName: "Dana",
  providers: [],
  guest: null,
  capabilities: [],
  description: null,
  lastMessageAt: null,
  openRequestCount: null,
};
const [first] = integrationClients([member], [{ ...agent, directory }], "dana");
if (!first) throw new Error("Missing client");
const input = {
  workspaceId: "office",
  workspaceSlug: "accounting",
  channel,
  channels,
  client: first,
  config: DEFAULT_INTEGRATION_CONFIG,
  target: "cursor-mdc",
  repository: "",
  rows: null,
  fileStyle: "live",
  action: "setup",
} as const;
const row = {
  id: 1,
  conversationId: "a",
  repository: "git@GitHub.com:acme/orders.git",
};
const latest = {
  conversationId: "a",
  version: 4,
  id: "v4",
  authorDisplayName: "Dana",
  authorParticipantId: "dana",
  createdAt: "2026-12-27T09:00:00Z",
};

test("[control:builder-clients] shell members come first, then workspace AI and every client preset", () => {
  const left = { ...member, status: "left" };
  const inactive = { ...agent, status: "revoked" };
  expect(
    integrationClients([left], [inactive], "dana").every(
      (c) => c.membership === "preset",
    ),
  ).toBe(true);
  const clients = integrationClients(
    [member, { ...member, kind: "human", participantId: "dana" }],
    [
      {
        ...agent,
        participantId: "another",
        handle: "bills",
        directory: {
          ...directory,
          ownerParticipantId: "sam",
          ownerDisplayName: "Sam",
        },
      },
      { ...agent, directory },
      { ...agent, participantId: "service", kind: "service" },
    ],
    "dana",
  );
  expect(
    clients.slice(0, 2).map((c) => [c.name, c.membership, c.label]),
  ).toEqual([
    ["Bookkeeper", "member", "Bookkeeper @book"],
    [
      "Bookkeeper, Sam",
      "outside",
      "Bookkeeper, Sam @bills, Not in this channel",
    ],
  ]);
  expect(clients[0]?.preset.instructionTargets[0]).toBe("cursor-mdc");
  expect(clients.slice(2).map((c) => c.id)).toEqual(
    AGENT_PRESETS.map((p) => p.slug),
  );
  expect(clients.slice(2).every((c) => c.membership === "preset")).toBe(true);
  expect(integrationClients([member], [], "dana")[0]?.preset.slug).toBe(
    "custom",
  );
  expect(
    integrationClients([member], [agent], "sam", [{ ...agent, directory }])[0]
      ?.name,
  ).toBe("Bookkeeper, Dana");
});

test("[control:builder-rules] only intact managed text overrides defaults", () => {
  const config = {
    mode: "updates_only",
    detail: "brief",
    screenshots: false,
    sharedFacts: false,
  } as const;
  const body = buildChannelIntegrationRules(config);
  expect(integrationRules({ ...latest, body })).toEqual({
    config,
    kind: "managed",
    badge: "Live v4",
  });
  expect(integrationRules({ ...latest, body: body + "\nAsk Dana." })).toEqual({
    config: DEFAULT_INTEGRATION_CONFIG,
    kind: "custom",
    badge: "Custom v4",
  });
  expect(integrationRules(null)).toEqual({
    config: DEFAULT_INTEGRATION_CONFIG,
    kind: "unset",
    badge: "Unset",
  });
});

test("[control:builder-files] one remote is optional and stays out of channel instructions", () => {
  const compact = integrationOutputs(input);
  expect(compact.prompt).toStartWith(
    "Set up Nech in my project .cursor/rules/nech.mdc.",
  );
  expect(compact.file).toContain('"agent":"Bookkeeper"');
  expect(compact.file).not.toContain("## Project updates");
  expect(compact.summary).toStartWith(
    "Bookkeeper posts updates and answers questions.",
  );
  const full = integrationOutputs({
    ...input,
    repository: row.repository,
    fileStyle: "full",
    action: "upgrade",
  });
  expect(full.prompt).toStartWith("Upgrade Nech");
  expect(full.prompt).toEndWith(full.file ?? "missing");
  expect(full.file).toContain("github.com/acme/orders");
  expect(full.file).toEndWith(full.rules);
  expect(full.rules).not.toContain("acme/orders");
  for (const repository of [
    "../offers",
    "bad",
    "https://github.com//offers",
    "a\\b",
  ]) {
    expect(integrationOutputs({ ...input, repository }).file).toBeNull();
  }
});

test("[control:builder-projects] adding a project skips archived channels and conflicts use the canonical remote", () => {
  let rows = editProjects([row], { kind: "add", channels });
  expect(rows[1]?.conversationId).toBe("b");
  expect(integrationOutputs({ ...input, rows }).error).toContain(
    "Enter a repository",
  );
  rows = editProjects(rows, {
    kind: "update",
    id: 2,
    change: { repository: "https://github.com/acme/orders/" },
  });
  const conflict = integrationOutputs({ ...input, rows });
  expect(conflict.error).toContain("one channel");
  expect(conflict.file).toBeNull();
  expect(conflict.prompt).toBeNull();
  rows = editProjects(rows, {
    kind: "update",
    id: 2,
    change: { conversationId: "a" },
  });
  expect(integrationOutputs({ ...input, rows }).error).toBeNull();
  rows = editProjects(rows, {
    kind: "update",
    id: 2,
    change: { conversationId: "b", repository: "github.com/acme/offers" },
  });
  const result = integrationOutputs({ ...input, rows, action: "upgrade" });
  expect(result.prompt).toStartWith("Upgrade Nech in my private global");
  expect(result.file).toContain('"channel":"b"');
  expect(result.file).toContain("Keep this map private");
  expect(
    integrationOutputs({ ...input, rows, channels: [channel] }).error,
  ).toContain("active channel");
  expect(editProjects(rows, { kind: "remove", id: 2 })).toEqual([row]);
  expect(editProjects([row], { kind: "remove", id: 1 })).toEqual([row]);
});

test("[control:builder-bot] hosted clients start with replacement instructions, and an oversized prompt leaves the file available", () => {
  expect(
    AGENT_PRESETS.filter((p) => defaultAction(p) === "bot").map((p) => p.slug),
  ).toEqual(["claude", "muse", "chatgpt", "grok"]);
  const prompt = integrationOutputs({ ...input, action: "bot" }).prompt;
  expect(prompt).toContain('Replace the Nech instructions for "Bookkeeper"');
  expect(prompt).toContain("#orders");
  const many = Array.from({ length: 40 }, (_, i) => ({
    ...channel,
    slug: "orders".repeat(9) + i,
    conversationId: "channel" + i,
  }));
  const large = integrationOutputs({
    ...input,
    channels: many,
    rows: many.map((c, id) => ({
      id,
      conversationId: c.conversationId,
      repository: "acme/" + id,
    })),
    action: "bot",
  });
  expect(large.prompt).toBeNull();
  expect(large.promptError).toContain("2,000 characters");
  expect(large.file).toContain('"channel":"channel39"');
});

test("[control:builder-scopes] warn only for known current grants and never combine different tokens", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const grant = {
    scopes: ["messages:read", "messages:send"],
    revokedAt: null,
    expiresAt: null,
  } as const;
  const expired = { ...grant, expiresAt: "2026-12-27T12:00:00Z", scopes: [] };
  const revoked = { ...grant, revokedAt: "2026-12-27T12:00:00Z", scopes: [] };
  expect(knownScopes([expired, revoked], now)).toBeUndefined();
  expect(knownScopes([grant, expired, revoked], now)).toEqual(grant.scopes);
  expect(knownScopes([grant, { ...grant, scopes: [] }], now)).toBeUndefined();
  expect(integrationOutputs(input).missing).toEqual([]);
  expect(
    integrationOutputs({ ...input, scopes: grant.scopes }).missing,
  ).toContain("read files");
  const match = {
    participantId: "book",
    participantKind: "agent",
    status: "active",
    provider: "cursor",
    connectionId: "first",
  } as const;
  expect(
    integrationConnection([match, { ...match, status: "revoked" }], first),
  ).toEqual(match);
  expect(
    integrationConnection([match, { ...match, connectionId: "second" }], first),
  ).toBeUndefined();
});
