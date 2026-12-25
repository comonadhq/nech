import { describe, expect, test } from "bun:test";
import { parseParticipantId } from "@nech/auth";
import {
  allowedWorkActions,
  type HandoffActionFacts,
  type HandoffStatus,
  type RequestActionFacts,
  type WorkActionFacts,
  type WorkViewer,
} from "@nech/domain";

function person(n: number) {
  const parsed = parseParticipantId(
    `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  );
  if (!parsed.ok) throw new Error("invalid fixture");
  return parsed.value;
}
const NOW = new Date("2026-12-25T12:00:00.000Z");
const seconds = (n: number) => new Date(NOW.getTime() + n * 1_000);

const viewer = (n: number, over: Partial<WorkViewer> = {}): WorkViewer => ({
  participantId: person(n),
  canManageWorkspace: false,
  capabilities: [],
  observedAt: NOW,
  ...over,
});
const asker = viewer(1);
const doer = viewer(2);
const member = viewer(3);
const admin = viewer(4, { canManageWorkspace: true });

const directed: RequestActionFacts = {
  kind: "request",
  status: "requested",
  awaiting: null,
  isClaimable: false,
  requiresReview: true,
  requesterParticipantId: asker.participantId,
  assigneeParticipantId: doer.participantId,
  requiredCapabilities: [],
  expiresAt: seconds(3_600),
  leaseExpiresAt: null,
  goneSide: null,
  isArchived: false,
  isWorkspaceWritable: true,
};
const pool: RequestActionFacts = {
  ...directed,
  isClaimable: true,
  assigneeParticipantId: null,
  requiredCapabilities: ["sql"],
};
const claimed: RequestActionFacts = {
  ...pool,
  status: "accepted",
  assigneeParticipantId: doer.participantId,
  leaseExpiresAt: seconds(600),
};
const handoff: HandoffActionFacts = {
  kind: "handoff",
  status: "open",
  senderParticipantId: asker.participantId,
  recipientParticipantId: doer.participantId,
  isDirectChat: false,
  goneSide: null,
  isArchived: false,
  isWorkspaceWritable: true,
};

function allowed(item: WorkActionFacts, who: WorkViewer): string {
  return allowedWorkActions(item, who)
    .actions.flatMap(({ action, refusal }) =>
      refusal === null ? [action] : [],
    )
    .join(" ");
}
function refusal(item: WorkActionFacts, who: WorkViewer, name: string) {
  return allowedWorkActions(item, who).actions.find(
    ({ action }) => action === name,
  )?.refusal;
}

describe("permitted actions of a Request", () => {
  test.each<
    [string, RequestActionFacts, asker: string, doer: string, member: string]
  >([
    ["requested", directed, "cancel", "accept decline respond", ""],
    [
      "accepted",
      { ...directed, status: "accepted" },
      "cancel",
      "respond ask_input fail",
      "",
    ],
    [
      "a question for the requester",
      { ...directed, status: "needs_input", awaiting: "requester" },
      "provide_input cancel",
      "respond fail",
      "",
    ],
    [
      "a result that came back",
      { ...directed, status: "needs_input", awaiting: "assignee" },
      "cancel",
      "respond fail",
      "",
    ],
    [
      "submitted",
      { ...directed, status: "submitted" },
      "complete return cancel",
      "",
      "",
    ],
    ["completed", { ...directed, status: "completed" }, "", "", ""],
    ["expired", { ...directed, status: "expired" }, "", "", ""],
    [
      "claimed",
      claimed,
      "cancel",
      "respond ask_input renew_lease release fail",
      "",
    ],
    [
      "claimed, with a question for the requester",
      {
        ...claimed,
        status: "needs_input",
        awaiting: "requester",
        leaseExpiresAt: null,
      },
      "provide_input cancel",
      "",
      "",
    ],
    [
      "claimed, with a result that came back",
      { ...claimed, status: "needs_input", awaiting: "assignee" },
      "cancel",
      "respond renew_lease release fail",
      "",
    ],
    [
      "claimed and submitted",
      { ...claimed, status: "submitted", leaseExpiresAt: null },
      "complete return cancel",
      "",
      "",
    ],
  ])("%s", (_name, item, byAsker, byDoer, byMember) => {
    expect(allowed(item, asker)).toBe(byAsker);
    expect(allowed(item, doer)).toBe(byDoer);
    expect(allowed(item, member)).toBe(byMember);
  });

  test("an open pool Request goes to a person with each needed Capability, and never to its requester", () => {
    const skilled = viewer(3, { capabilities: ["billing", "sql"] });
    expect(allowed(pool, skilled)).toBe("claim");
    expect(allowed(claimed, skilled)).toBe("");
    expect(
      allowed(pool, { ...skilled, participantId: asker.participantId }),
    ).toBe("cancel");
    expect(refusal(pool, member, "claim")).toBe("missing_capabilities");
    expect(allowedWorkActions(pool, member).missingCapabilities).toEqual([
      "sql",
    ]);
  });

  test("after its lease a claim is open again, also for the last claimant", () => {
    const lapsed = { ...claimed, leaseExpiresAt: NOW };
    expect(allowed(lapsed, { ...doer, capabilities: ["sql"] })).toBe("claim");
    expect(allowed(lapsed, asker)).toBe("cancel");
    expect(allowed({ ...claimed, leaseExpiresAt: seconds(1) }, doer)).toBe(
      "respond ask_input renew_lease release fail",
    );
  });

  test("a passed deadline ends each open Request, but not one that waits for its review", () => {
    const late = { expiresAt: NOW };
    expect(allowed({ ...directed, ...late }, doer)).toBe("");
    expect(allowed({ ...directed, ...late }, admin)).toBe("");
    expect(refusal({ ...directed, ...late }, doer, "accept")).toBe("expired");
    expect(allowed({ ...directed, status: "submitted", ...late }, asker)).toBe(
      "complete return cancel",
    );
  });

  test("an inactive other side stops only the actions that need it", () => {
    const requesterGone = { goneSide: "asker" } as const;
    expect(allowed({ ...directed, ...requesterGone }, doer)).toBe("decline");
    expect(
      allowed({ ...directed, requiresReview: false, ...requesterGone }, doer),
    ).toBe("decline respond");
    expect(allowed({ ...claimed, ...requesterGone }, doer)).toBe(
      "renew_lease release fail",
    );
    expect(
      allowed({ ...directed, status: "submitted", goneSide: "asked" }, asker),
    ).toBe("complete cancel");
    expect(
      refusal(
        { ...pool, ...requesterGone },
        { ...member, capabilities: ["sql"] },
        "claim",
      ),
    ).toBe("other_side_gone");
  });

  test("an archived chat leaves only the cancel of an admin", () => {
    const archived = { isArchived: true };
    expect(allowed({ ...directed, ...archived }, asker)).toBe("");
    expect(allowed({ ...claimed, ...archived }, doer)).toBe("");
    expect(refusal({ ...claimed, ...archived }, doer, "renew_lease")).toBe(
      "archived",
    );
    expect(
      allowed(
        { ...directed, ...archived },
        { ...asker, canManageWorkspace: true },
      ),
    ).toBe("admin_cancel");
  });

  test("the Read-Only Lock leaves only the ends of an item", () => {
    const locked = { isWorkspaceWritable: false };
    expect(allowed({ ...directed, ...locked }, doer)).toBe("decline");
    expect(allowed({ ...claimed, ...locked }, doer)).toBe("fail");
    expect(
      allowed({ ...directed, status: "submitted", ...locked }, asker),
    ).toBe("cancel");
    expect(allowed({ ...directed, ...locked }, admin)).toBe("admin_cancel");
    expect(refusal({ ...directed, ...locked }, doer, "accept")).toBe(
      "read_only",
    );
  });

  test("under the Read-Only Lock a lapsed lease stops each side, but not an admin", () => {
    const stuck = {
      ...claimed,
      leaseExpiresAt: NOW,
      isWorkspaceWritable: false,
    };
    expect(allowed(stuck, asker)).toBe("");
    expect(refusal(stuck, asker, "cancel")).toBe("read_only");
    expect(allowed(stuck, admin)).toBe("admin_cancel");
  });

  test("an admin who is the requester gets one cancel", () => {
    const boss = { ...asker, canManageWorkspace: true };
    expect(allowed(directed, boss)).toBe("cancel");
    expect(refusal(directed, boss, "admin_cancel")).toBe("cancel_as_side");
    expect(allowed(directed, admin)).toBe("admin_cancel");
  });
});

describe("permitted actions of a Handoff", () => {
  test("the actions that a person can do stand first, the most useful one at the start", () => {
    const orderOf = (item: WorkActionFacts, who: WorkViewer) =>
      allowedWorkActions(item, who).actions.map(({ action }) => action);
    expect(orderOf(handoff, doer)).toEqual([
      "accept",
      "decline",
      "return_result",
      "ask_clarification",
      "provide_clarification",
      "complete",
      "cancel",
      "admin_cancel",
    ]);
    expect(orderOf({ ...handoff, status: "returned" }, asker)).toEqual([
      "complete",
      "cancel",
      "accept",
      "return_result",
      "ask_clarification",
      "decline",
      "provide_clarification",
      "admin_cancel",
    ]);
  });

  test.each<[HandoffStatus, sender: string, recipient: string, admin: string]>([
    [
      "open",
      "cancel",
      "accept decline return_result ask_clarification",
      "admin_cancel",
    ],
    [
      "accepted",
      "cancel",
      "return_result ask_clarification decline",
      "admin_cancel",
    ],
    [
      "needs_clarification",
      "provide_clarification cancel",
      "return_result decline",
      "admin_cancel",
    ],
    ["returned", "complete cancel", "", "admin_cancel"],
    ["completed", "", "", ""],
    ["declined", "", "", ""],
    ["cancelled", "", "", ""],
  ])("%s", (status, bySender, byRecipient, byAdmin) => {
    const item = { ...handoff, status };
    expect(allowed(item, asker)).toBe(bySender);
    expect(allowed(item, doer)).toBe(byRecipient);
    expect(allowed(item, admin)).toBe(byAdmin);
    expect(allowed(item, member)).toBe("");
  });

  test.each<
    [string, Partial<HandoffActionFacts>, sender: string, recipient: string]
  >([
    ["an archived chat", { isArchived: true }, "", ""],
    [
      "a direct chat whose sender left",
      { isDirectChat: true, goneSide: "asker" },
      "",
      "",
    ],
    [
      "a Channel whose sender left",
      { goneSide: "asker" },
      "cancel",
      "accept decline return_result ask_clarification",
    ],
    ["the Read-Only Lock", { isWorkspaceWritable: false }, "cancel", "decline"],
  ])("%s", (_name, over, bySender, byRecipient) => {
    const item = { ...handoff, ...over };
    expect(allowed(item, asker)).toBe(bySender);
    expect(allowed(item, doer)).toBe(byRecipient);
    expect(allowed(item, admin)).toBe("admin_cancel");
  });
});
