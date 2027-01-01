import { afterEach, expect, test } from "bun:test";
import type { GetApprovalResponseDto } from "@nech/contracts";
import { readAllApprovals } from "../src/components/work/read-approvals";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const AT = "2026-12-26T12:00:00.000Z";
const id = (n: number) =>
  `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const approval = (n: number): GetApprovalResponseDto => ({
  approvalId: id(n),
  action: "send.invoice",
  consequences: "Acme gets the invoice.",
  reason: "It is due.",
  artefactSha256: null,
  artefactVersionId: null,
  consumedAt: null,
  conversationId: id(900),
  createdAt: AT,
  decidedAt: null,
  expiresAt: AT,
  handoffId: null,
  parameters: {},
  parametersSha256: "0".repeat(64),
  requestId: null,
  requesterParticipantId: id(901),
  requiredApproverParticipantId: id(902),
  status: "pending",
  terminalAt: null,
});

function answerWith(countOfPages: number): string[] {
  const asked: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      asked.push(new URL(String(input), "http://nech.local").search);
      const page = asked.length;
      return Response.json({
        items: [approval(page)],
        nextCursor: page < countOfPages ? id(page) : null,
      });
    },
    { preconnect: realFetch.preconnect },
  );
  return asked;
}

const signal = new AbortController().signal;

test("[control:b06-approval-pages] the list reads each page to the end, because the server does not sort by time", async () => {
  const asked = answerWith(3);
  const read = await readAllApprovals(
    "team",
    { chat: id(900), answer: "declined" },
    signal,
  );
  expect(read.approvals.map(({ approvalId }) => approvalId)).toEqual([
    id(1),
    id(2),
    id(3),
  ]);
  expect(read.hasMore).toBe(false);
  expect(asked).toEqual([
    `?limit=200&conversationId=${id(900)}&status=declined`,
    `?limit=200&conversationId=${id(900)}&status=declined&cursor=${id(1)}`,
    `?limit=200&conversationId=${id(900)}&status=declined&cursor=${id(2)}`,
  ]);
});

test("[control:b06-approval-limit] with more than five pages the list stops and says that there are more", async () => {
  const asked = answerWith(9);
  const read = await readAllApprovals(
    "team",
    { chat: null, answer: "expired" },
    signal,
  );
  expect(asked).toHaveLength(5);
  expect(asked[0]).toBe("?limit=200");
  expect(read.approvals).toHaveLength(5);
  expect(read.hasMore).toBe(true);
});
