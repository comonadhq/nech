import { EMPTY_DRAFT } from "../src/lib/chat-memory";
import {
  createTabStorage,
  OFFICE,
  openTab,
  settle,
} from "./support/typing-tab";
import {
  deliveryHistory,
  nextDeliveryOffset,
  hasOutbound,
  isInternalOnlyMessage,
  parseDeliveryList,
  parseSyncList,
  canManageSync,
  waitingLabel,
} from "../src/lib/channel-sync";
import { expect, test } from "bun:test";
import {
  createPendingSubmission,
  toRetrySendInput,
} from "../src/lib/pending-send";

test("[control:sync-note] a retry keeps an internal note inside the channel", () => {
  const pending = createPendingSubmission({
    conversationId: crypto.randomUUID(),
    channelSlug: "orders",
    channelName: "Orders",
    text: "Check the quote first.",
    idempotencyKey: crypto.randomUUID(),
    syncExternal: false,
  });
  expect(toRetrySendInput(pending).syncExternal).toBe(false);
});

test("[control:sync-audience] imported messages do not get the Nech only label", () => {
  const imported = {
    status: "live",
    syncExternal: false,
    senderKind: "service",
    senderParticipantId: "ABCD1234-5678-4ABC-9DEF-0123456789AB",
    senderHandle: "sync-abcd123456784abc9def0123456",
  } as const;
  expect(isInternalOnlyMessage(imported)).toBe(false);
  for (const senderKind of ["human", "agent"] as const)
    expect(isInternalOnlyMessage({ ...imported, senderKind })).toBe(true);
  const service = {
    ...imported,
    senderHandle: "sync-abcd123456784abc9def0123457",
  };
  expect(isInternalOnlyMessage(service)).toBe(true);
  expect(isInternalOnlyMessage({ ...service, syncExternal: true })).toBe(false);
  expect(isInternalOnlyMessage({ ...service, status: "redacted" })).toBe(false);
  expect(isInternalOnlyMessage({ ...service, status: "deleted" })).toBe(false);
});

test("[control:sync-visibility] only active sending destinations offer an internal note", () => {
  expect(hasOutbound([])).toBe(false);
  expect(
    hasOutbound([
      { status: "active", direction: "inbound" },
      { status: "paused", direction: "two_way" },
      { status: "disabled", direction: "outbound" },
    ]),
  ).toBe(false);
  for (const direction of ["outbound", "two_way"] as const)
    expect(hasOutbound([{ direction, status: "active" }])).toBe(true);
  expect(canManageSync("human", "owner", false)).toBe(true);
  expect(canManageSync("human", "member", true)).toBe(true);
  expect(canManageSync("human", "member", false)).toBe(false);
  expect(canManageSync("external_contact", "guest", false)).toBe(false);
  expect(waitingLabel(1)).toBe("1 AI message waiting to share");
  expect(waitingLabel(3)).toBe("3 AI messages waiting to share");
});

function sampleDelivery(id: string) {
  return {
    id,
    conversationId: id,
    syncId: id,
    senderParticipantId: id,
    messageId: id,
    attempt: 0,
    createdAt: new Date().toISOString(),
    approvedByParticipantId: null,
    rejectedByParticipantId: null,
    providerMessageId: null,
    lastFailureCode: null,
    status: "awaiting_approval",
  } as const;
}

test("[control:sync-history] advance by full pages and show an overlapping delivery only once", () => {
  const id = crypto.randomUUID();
  const latest = sampleDelivery(id);
  const destination = { id, conversationId: id };
  const first = Array.from({ length: 100 }, () => ({
    ...latest,
    id: crypto.randomUUID(),
  }));
  const oldest = { ...latest, id: crypto.randomUUID() };
  const short = [...first.slice(-1), oldest];
  expect(nextDeliveryOffset(0, first.length)).toBe(100);
  expect(nextDeliveryOffset(100, first.length)).toBe(200);
  expect(nextDeliveryOffset(100, short.length)).toBeUndefined();
  expect(nextDeliveryOffset(0, 99)).toBeUndefined();
  expect(nextDeliveryOffset(0, 0)).toBeUndefined();
  expect(
    deliveryHistory([{ items: first }, { items: short }], destination),
  ).toEqual([...first, oldest]);
});

test("[control:sync-responses] refuse unknown fields before caching destinations or deliveries", () => {
  const id = crypto.randomUUID();
  const sync = {
    id,
    conversationId: id,
    displayName: "Flowers",
    provider: "slack",
    direction: "outbound",
    status: "active",
    aiSyncMode: "hold",
    team: false,
    targetRef: "C0123456789",
  } as const;
  const delivery = sampleDelivery(id);
  expect(parseSyncList({ items: [sync] })).toEqual({ items: [sync] });
  expect(parseDeliveryList({ items: [delivery] })).toEqual({
    items: [delivery],
  });
  expect(
    parseSyncList({ items: [{ ...sync, secret: "unexpected" }] }),
  ).toBeUndefined();
  expect(
    parseDeliveryList({ items: [{ ...delivery, token: "unexpected" }] }),
  ).toBeUndefined();
});

test("[control:sync-draft] reopening a draft preserves its audience until it is cleared", async () => {
  const store = createTabStorage();
  openTab(store).memory.setDraft(OFFICE, {
    text: "Check our budget.",
    syncExternal: false,
  });
  await settle();
  const { memory } = openTab(store);
  await settle();
  expect(memory.getDraft(OFFICE).syncExternal).toBe(false);
  memory.setDraft(OFFICE, EMPTY_DRAFT);
  memory.setDraft(OFFICE, { text: "Ready to share." });
  expect(memory.getDraft(OFFICE).syncExternal).toBeUndefined();
});
