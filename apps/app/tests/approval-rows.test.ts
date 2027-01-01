import { describe, expect, test } from "bun:test";
import type { GetApprovalResponseDto } from "@nech/contracts";
import {
  describeAnswer,
  findNextApprovalEndMs,
  groupApprovals,
  toApprovalRow,
  type ApprovalFilters,
} from "../src/lib/approval-rows";
import { nameWaitingItem } from "../src/lib/waiting-item-view";

const NOW_MS = Date.parse("2026-12-26T12:00:00.000Z");
const at = (hours: number) =>
  new Date(NOW_MS + hours * 3_600_000).toISOString();
const approval = (
  approvalId: string,
  over: Partial<GetApprovalResponseDto> = {},
): GetApprovalResponseDto => ({
  approvalId,
  action: "send.invoice",
  consequences: "Acme gets the invoice by mail.",
  reason: "It is due.",
  artefactSha256: null,
  artefactVersionId: null,
  consumedAt: null,
  conversationId: "money",
  createdAt: at(-5),
  decidedAt: null,
  expiresAt: at(72),
  handoffId: null,
  parameters: {},
  parametersSha256: "0",
  requestId: null,
  requesterParticipantId: "claude",
  requiredApproverParticipantId: "alice",
  status: "pending",
  terminalAt: null,
  ...over,
});
const ANY: ApprovalFilters = {
  chat: null,
  holder: null,
  starter: null,
  answer: null,
  waitsFor: null,
};
const reader = {
  viewerId: "alice",
  nowMs: NOW_MS,
  isWaitingForViewer: (_id: string) => false,
};
const idsOf = (
  approvals: readonly GetApprovalResponseDto[],
  filters: Partial<ApprovalFilters> = {},
  isWaitingForViewer = reader.isWaitingForViewer,
) =>
  Object.fromEntries(
    groupApprovals(
      approvals,
      { ...ANY, ...filters },
      { ...reader, isWaitingForViewer },
    ).map(({ group, rows }) => [group, rows.map(({ itemId }) => itemId)]),
  );

const asked = approval("asked", { status: "clarification_requested" });
const askedMe = approval("asked-me", {
  status: "clarification_requested",
  requesterParticipantId: "alice",
  requiredApproverParticipantId: "bob",
});
const bobs = approval("bobs", { requiredApproverParticipantId: "bob" });
const over = approval("over", { expiresAt: at(-1) });
const yes = approval("yes", {
  status: "approved",
  decidedAt: at(-1),
  conversationId: "office",
});
const no = approval("no", {
  status: "declined",
  decidedAt: at(-3),
  terminalAt: at(-3),
});

describe("the list of approvals", () => {
  test("[control:b06-approval-groups] an open approval stands with the person who must act, and all others are decided, the newest first", () => {
    expect(
      idsOf([no, bobs, asked, over, yes, askedMe, approval("mine")]),
    ).toEqual({
      needs_you: ["asked-me", "mine"],
      waits_for_others: ["bobs", "asked"],
      decided: ["yes", "no", "over"],
    });
  });

  test("[control:b06-approval-answered] a question that has its answer needs the approver again", () => {
    expect(idsOf([asked], {}, (id) => id === "asked").needs_you).toEqual([
      "asked",
    ]);
  });

  test("[control:b06-approval-filters] each filter leaves only its rows", () => {
    const all = [approval("mine"), bobs, asked, yes, no, over];
    expect(idsOf(all, { chat: "office" }).decided).toEqual(["yes"]);
    expect(idsOf(all, { holder: "bob" })).toEqual({
      needs_you: [],
      waits_for_others: ["bobs"],
      decided: [],
    });
    expect(idsOf(all, { starter: "alice" }).needs_you).toEqual([]);
    expect(idsOf(all, { answer: "declined" }).decided).toEqual(["no"]);
    expect(idsOf(all, { answer: "expired" }).decided).toEqual(["over"]);
    expect(idsOf(all, { waitsFor: "alice" })).toEqual({
      needs_you: ["mine"],
      waits_for_others: [],
      decided: [],
    });
    expect(idsOf(all, { waitsFor: "claude" }).waits_for_others).toEqual([
      "asked",
    ]);
  });
});

test("[control:b06-stored-text] a title that an admin removed, or that has a hidden character, shows as text that a person can read", () => {
  const nameTask = (title: string) =>
    nameWaitingItem({ kind: "request", title, about: null });
  expect(
    ["[redacted]", "Van\u202E for Tuesday", "Say [redacted]"].map(nameTask),
  ).toEqual([
    "Removed by an admin",
    "Van[U+202E] for Tuesday",
    "Say [redacted]",
  ]);
});

const HIDDEN = "send\u202E.invoice";
test.each([
  ["Acme gets the invoice by mail.", "Acme gets the invoice by mail."],
  ["Acme gets\u202E it.\nThen Hall gets it.", "Acme gets[U+202E] it."],
  [`${"word ".repeat(23)}123456789`, `${"word ".repeat(22)}word…`],
  ["[redacted]", null],
  [" \n ", null],
])(
  "[control:b06-approval-title] an approval has one name, what happens, in its row, on Work and on Home: %j",
  (consequences, name) => {
    const over = { action: HIDDEN, consequences };
    const { title, quietText } = toApprovalRow(approval("a", over), reader);
    const exactAction = "send[U+202E].invoice";
    expect({ title, quietText }).toEqual(
      name === null
        ? { title: exactAction, quietText: null }
        : { title: name, quietText: exactAction },
    );
    const waiting = { kind: "approval", title: HIDDEN } as const;
    expect(nameWaitingItem({ ...waiting, about: consequences })).toBe(title);
    expect(nameWaitingItem({ ...waiting, about: title })).toBe(title);
  },
);

test.each([
  [approval("a"), { kind: "other", text: "No answer yet", isUrgent: false }],
  [
    approval("a", { expiresAt: at(7) }),
    { kind: "ends", text: "ends in 7 h", isUrgent: false },
  ],
  [
    approval("a", { expiresAt: at(0.5) }),
    { kind: "ends", text: "ends in 30 min", isUrgent: true },
  ],
  [yes, { kind: "yes", text: "Yes", isUrgent: false }],
  [no, { kind: "other", text: "No", isUrgent: false }],
  [over, { kind: "other", text: "Time is over", isUrgent: false }],
] as const)(
  "[control:b06-approval-answer] the answer of a row has plain words (%#)",
  (one, answer) => {
    expect(describeAnswer(toApprovalRow(one, reader), NOW_MS)).toEqual(answer);
  },
);

test("[control:b06-approval-end] the list reads again when the next open approval ends", () => {
  const groups = groupApprovals(
    [approval("a", { expiresAt: at(3) }), approval("b"), over, yes],
    ANY,
    reader,
  );
  expect(findNextApprovalEndMs(groups, NOW_MS)).toBe(NOW_MS + 3 * 3_600_000);
  expect(findNextApprovalEndMs([], NOW_MS)).toBeNull();
});
