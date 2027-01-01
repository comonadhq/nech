import { expect, test } from "bun:test";
import {
  findNextWorkEndMs,
  findWorkRow,
  holdWorkOrder,
} from "../src/lib/work-order";
import type {
  WorkGroupDto,
  WorkGroupId,
  WorkRowDto,
} from "../src/lib/work-words";

const NOW_MS = Date.parse("2026-12-25T12:00:00.000Z");
const at = (minutes: number) =>
  new Date(NOW_MS + minutes * 60_000).toISOString();
const person = {
  participantId: "alice",
  displayName: "Alice Morgan",
  kind: "human",
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
} as const;
const row = (
  itemId: string,
  group: WorkGroupId,
  changedMinutes: number,
  over: Partial<WorkRowDto> = {},
): WorkRowDto => ({
  itemId,
  kind: "request",
  title: itemId,
  status: "accepted",
  group,
  conversation: {
    conversationId: "office",
    kind: "public_channel",
    channelSlug: "office",
    channelName: "office",
    archived: false,
  },
  starter: person,
  holder: person,
  waitsForParticipantId: null,
  goneSide: null,
  changedAt: at(changedMinutes),
  request: null,
  nextAction: null,
  line: null,
  ...over,
});
const group = (
  id: WorkGroupId,
  ...rows: readonly WorkRowDto[]
): WorkGroupDto => ({ group: id, count: rows.length, rows });
const order = (groups: readonly WorkGroupDto[]) =>
  groups.map(({ group: id, rows }) => [
    id,
    ...rows.map(({ itemId }) => itemId),
  ]);

const HELD = [
  group("needs_you", row("offer", "needs_you", -30)),
  group(
    "in_progress",
    row("mails", "in_progress", -9),
    row("trip", "in_progress", -48),
  ),
];

test("[control:b06-held-order] while a row is open, each row keeps its place and gets its newest words", () => {
  const latest = [
    group("needs_you", row("trip", "needs_you", 0, { title: "Trip to Rome" })),
    group("in_progress", row("mails", "in_progress", -9)),
  ];
  const { groups, changes } = holdWorkOrder(HELD, latest);
  expect(order(groups)).toEqual([
    ["needs_you", "offer"],
    ["in_progress", "mails", "trip"],
  ]);
  expect(findWorkRow(groups, "trip")).toMatchObject({
    title: "Trip to Rome",
    group: "needs_you",
  });
  expect(changes).toBe(2);
});

test("[control:b06-held-count] the number of changes counts each new, moved, changed and gone row one time", () => {
  const count = (...latest: readonly WorkGroupDto[]) =>
    holdWorkOrder(HELD, latest).changes;
  const [needs, moving] = HELD;
  if (needs === undefined || moving === undefined) throw new Error("no groups");
  expect(count(...HELD)).toBe(0);
  expect(count(needs, group("in_progress", ...moving.rows.toReversed()))).toBe(
    0,
  );
  expect(
    count(
      group("needs_you", row("van", "needs_you", 0), ...needs.rows),
      moving,
    ),
  ).toBe(1);
  expect(
    count(
      needs,
      group(
        "in_progress",
        row("trip", "in_progress", 0),
        row("mails", "in_progress", -9),
      ),
    ),
  ).toBe(1);
  expect(count(group("needs_you"), moving)).toBe(1);
});

test("[control:b06-next-end] the page reads again at the next end of a task or of a claim, and never for a closed one", () => {
  const facts = (expires: number, lease: number | null) => ({
    request: {
      awaiting: null,
      isClaimable: false,
      requiredCapabilities: [],
      expiresAt: at(expires),
      leaseExpiresAt: lease === null ? null : at(lease),
    },
  });
  expect(findNextWorkEndMs(HELD, NOW_MS)).toBeNull();
  expect(
    findNextWorkEndMs(
      [
        group(
          "in_progress",
          row("over", "in_progress", -9, facts(-5, null)),
          row("claimed", "in_progress", -9, facts(90, 40)),
        ),
        group("closed", row("closed", "closed", -9, facts(10, null))),
      ],
      NOW_MS,
    ),
  ).toBe(NOW_MS + 40 * 60_000);
});
