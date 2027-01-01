import { describe, expect, test } from "bun:test";
import {
  findWorkHrefOfApprovals,
  findWorkHrefOfChat,
  findWorkHrefOfTasks,
} from "../src/lib/old-work-addresses";
import { sanitizeReturnUrl } from "../src/lib/return-url";

const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("the old addresses", () => {
  test.each([
    ["request", {}, "/w/team/work?kind=request"],
    ["handoff", {}, "/w/team/work?kind=handoff"],
    ["request", { requestId: id(1) }, `/w/team/work?requestId=${id(1)}`],
    ["handoff", { handoffId: id(2) }, `/w/team/work?handoffId=${id(2)}`],
    ["request", { requestId: "wrong" }, "/w/team/work?kind=request"],
    ["request", { requestId: [id(1), id(2)] }, "/w/team/work?kind=request"],
  ] as const)(
    "[control:b06-old-tasks] a page of tasks opens the same task or kind on Work (%#)",
    (kind, search, href) => {
      expect(findWorkHrefOfTasks("team", kind, search)).toBe(href);
    },
  );

  test.each([
    [{}, "?view=approvals"],
    [{ approvalId: id(3) }, `?view=approvals&approvalId=${id(3)}`],
    [
      { status: "approved", conversationId: id(4) },
      `?view=approvals&answer=approved&in=${id(4)}`,
    ],
    [{ tab: "awaiting" }, `?view=approvals&show=waiting&who=${id(9)}`],
    [{ tab: "requested" }, `?view=approvals&from=${id(9)}`],
    [{ tab: "all" }, "?view=approvals"],
  ] as const)(
    "[control:b06-old-approvals] the page of approvals keeps its item, its filters and its tab (%#)",
    (search, query) => {
      const read = (href: string) =>
        Object.fromEntries(new URL(href, "http://nech.local").searchParams);
      expect(read(findWorkHrefOfApprovals("team", search, id(9)))).toEqual(
        read(`/w/team/work${query}`),
      );
    },
  );

  test("[control:b06-old-chat-tab] the tab of a chat opens Work with this chat", () => {
    expect(findWorkHrefOfChat("team", id(5))).toBe(`/w/team/work?in=${id(5)}`);
  });
});

describe("the address after a sign-in", () => {
  test("[control:b06-sign-in-address] each name of Work stays, and a wrong value goes away", () => {
    const every = new URLSearchParams({
      view: "board",
      requestId: id(1),
      in: id(2),
      holder: id(3),
      from: id(4),
      state: "silent",
      kind: "request",
      show: "waiting",
      who: id(5),
      new: "handoff",
    });
    const kept = new URL(
      sanitizeReturnUrl(`/w/team/work?${every}`),
      "http://nech.local",
    );
    expect(kept.pathname).toBe("/w/team/work");
    expect(Object.fromEntries(kept.searchParams)).toEqual(
      Object.fromEntries(every),
    );
    expect(
      sanitizeReturnUrl("/w/team/work?state=done&next=//evil.example&in=x"),
    ).toBe("/w/team/work");
  });

  test("[control:b06-sign-in-old] the old pages stay possible, because their links are in old Messages", () => {
    for (const path of [
      `/w/team/requests?requestId=${id(1)}`,
      `/w/team/handoffs?handoffId=${id(1)}`,
      `/w/team/approvals?approvalId=${id(1)}`,
      "/w/team/channels/general?view=tasks",
    ])
      expect(sanitizeReturnUrl(path)).toBe(path);
  });
});
