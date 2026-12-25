import { expect, test } from "bun:test";
import {
  buildConfirmationEmail,
  buildContactLookup,
  buildNewsLookup,
  parseContactLookup,
  parseNewsChoice,
  planWaitlistConfirm,
  readResendWrite,
  type ResendCall,
  type WaitlistClaim,
  type WaitlistConfirmInput,
} from "../src";

const SUBMITTED_AT_MS = Date.parse("2026-12-23T10:00:00.000Z");
const CONFIRMED_AT_MS = Date.parse("2026-12-23T10:05:00.000Z");

const claim: WaitlistClaim = {
  email: "ada@example.com",
  agents: ["claude-code", "codex"],
  formVersion: "2026-12-23",
  submittedAtMs: SUBMITTED_AT_MS,
};

const consentRecord = {
  waitlist_submitted_at: 1_798_020_000_000,
  waitlist_confirmed_at: "2026-12-23T10:05:00.000Z",
  waitlist_form_version: "2026-12-23",
  waitlist_agents: "claude-code,codex",
};

const joinedEvent: ResendCall = {
  method: "POST",
  path: "/events/send",
  idempotencyKey:
    "waitlist.joined/fd21f9caa7db82302d98358712b727e9f7d215d7e5b3ee00bd3eab5ea380a98d",
  body: {
    event: "waitlist.joined",
    email: "ada@example.com",
    payload: { agents: "claude-code,codex" },
  },
};

function plan(input: Partial<WaitlistConfirmInput>): readonly ResendCall[] {
  return planWaitlistConfirm({
    contact: "absent",
    claim,
    destination: { segmentId: "segment-1", newsTopicId: "topic-1" },
    confirmedAtMs: CONFIRMED_AT_MS,
    ...input,
  });
}

function emailFor(changes: Partial<WaitlistClaim>): ResendCall {
  return buildConfirmationEmail({
    from: "Waiting list <hello@example.test>",
    confirmUrl: "https://site.test/waitlist/confirm?token=v1.sealed",
    claim: { ...claim, ...changes },
  });
}

test("[control:waitlist-consent-plan] only a claim newer than the stored marker subscribes a person", () => {
  const subscribe: readonly ResendCall[] = [
    {
      method: "POST",
      path: "/contacts/ada%40example.com/segments/segment-1",
    },
    {
      method: "PATCH",
      path: "/contacts/ada%40example.com/topics",
      body: [{ id: "topic-1", subscription: "opt_in" }],
    },
    {
      method: "PATCH",
      path: "/contacts/ada%40example.com",
      body: { unsubscribed: false, properties: consentRecord },
    },
    joinedEvent,
  ];

  expect(plan({ contact: "absent" })).toStrictEqual([
    {
      method: "POST",
      path: "/contacts",
      body: {
        email: "ada@example.com",
        segments: [{ id: "segment-1" }],
        topics: [{ id: "topic-1", subscription: "opt_in" }],
        properties: consentRecord,
      },
    },
    joinedEvent,
  ]);
  for (const [appliedClaimMs, expected] of [
    [null, subscribe],
    [SUBMITTED_AT_MS - 1, subscribe],
    [SUBMITTED_AT_MS, [joinedEvent]],
    [SUBMITTED_AT_MS + 1, []],
  ] as const)
    expect([
      appliedClaimMs,
      plan({ contact: { appliedClaimMs, isUnsubscribed: false } }),
    ]).toStrictEqual([appliedClaimMs, expected]);
});

test("[control:waitlist-event-key] two people never share an Event key, and one address has one email key", () => {
  const eventKey = (changes: Partial<WaitlistClaim>) =>
    plan({ claim: { ...claim, ...changes } }).at(-1)?.idempotencyKey;

  expect(
    new Set([
      eventKey({}),
      eventKey({ email: "bob@example.com" }),
      eventKey({ submittedAtMs: SUBMITTED_AT_MS + 1 }),
    ]).size,
  ).toBe(3);
  expect(
    plan({
      contact: { appliedClaimMs: SUBMITTED_AT_MS, isUnsubscribed: false },
      confirmedAtMs: CONFIRMED_AT_MS + 60_000,
    }),
  ).toStrictEqual([joinedEvent]);

  const emailKey =
    "waitlist.confirm/b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72";
  expect(
    [
      emailFor({}),
      emailFor({ agents: [], submittedAtMs: SUBMITTED_AT_MS + 1 }),
      emailFor({ email: "bob@example.com" }),
    ].map(({ idempotencyKey }) => idempotencyKey === emailKey),
  ).toStrictEqual([true, true, false]);
});

test("[control:waitlist-contact-read] reads only the documented Resend answers", () => {
  expect(buildContactLookup("ada+x/y@example.com")).toStrictEqual({
    method: "GET",
    path: "/contacts/ada%2Bx%2Fy%40example.com",
  });

  const contact = (properties: unknown) => ({
    object: "contact",
    id: "e169aa45-1ecf-4183-9955-b1499d5701d3",
    email: "ada@example.com",
    first_name: null,
    last_name: null,
    created_at: "2026-10-06 23:47:56.678+00",
    unsubscribed: true,
    properties,
  });
  const marker = (value: unknown, type: unknown = "number") =>
    contact({ waitlist_submitted_at: { value, type } });

  expect(parseContactLookup(200, marker(SUBMITTED_AT_MS))).toStrictEqual({
    appliedClaimMs: SUBMITTED_AT_MS,
    isUnsubscribed: true,
  });
  expect(
    parseContactLookup(
      200,
      contact({ company_name: { value: "Acme Corp", type: "string" } }),
    ),
  ).toStrictEqual({ appliedClaimMs: null, isUnsubscribed: true });
  expect(parseContactLookup(404, { name: "not_found" })).toBe("absent");

  const unreadable: readonly (readonly [number, unknown])[] = [
    [200, contact({ waitlist_submitted_at: SUBMITTED_AT_MS })],
    [200, marker(SUBMITTED_AT_MS, "string")],
    [200, marker(String(SUBMITTED_AT_MS))],
    [200, marker(null)],
    [200, marker(-1)],
    [200, contact([])],
    [200, contact(undefined)],
    [200, { ...contact({}), object: "list" }],
    [200, null],
    [401, { name: "restricted_api_key" }],
    [404, null],
    [500, marker(SUBMITTED_AT_MS)],
  ];
  for (const [status, body] of unreadable)
    expect([status, body, parseContactLookup(status, body)]).toStrictEqual([
      status,
      body,
      "unreadable",
    ]);

  expect(buildNewsLookup("ada+x/y@example.com")).toStrictEqual({
    method: "GET",
    path: "/contacts/ada%2Bx%2Fy%40example.com/topics?limit=100",
  });
  const topics = (data: unknown) => ({ object: "list", has_more: false, data });
  const news = (subscription: unknown) => ({ id: "topic-1", subscription });
  const other = { id: "topic-2", subscription: "opt_out" };
  for (const [status, body, choice] of [
    [200, topics([other, news("opt_in")]), "opt_in"],
    [200, topics([news("opt_out")]), "opt_out"],
    [200, topics([other]), "unreadable"],
    [200, topics([news("paused")]), "unreadable"],
    [200, topics(null), "unreadable"],
    [200, { ...topics([news("opt_in")]), object: "contact" }, "unreadable"],
    [200, null, "unreadable"],
    [500, topics([news("opt_in")]), "unreadable"],
  ] as const)
    expect([body, parseNewsChoice(status, body, "topic-1")]).toStrictEqual([
      body,
      choice,
    ]);

  const writes: readonly (readonly [number, unknown])[] = [
    [200, { id: "49a3999c" }],
    [202, { object: "event", event: "waitlist.joined" }],
    [409, { name: "invalid_idempotent_request" }],
    [409, { name: "concurrent_idempotent_requests" }],
    [409, { name: "resource_locked" }],
    [429, { name: "daily_quota_exceeded" }],
    [500, { name: "invalid_idempotent_request" }],
    [200, null],
  ];
  expect(
    writes.map(([status, body]) => readResendWrite(status, body)),
  ).toStrictEqual([
    "accepted",
    "accepted",
    "duplicate",
    "duplicate",
    "refused",
    "refused",
    "refused",
    "refused",
  ]);
});

test("[control:waitlist-consent-record] the email states the address, agents and purpose, and the Contact keeps the consent", () => {
  expect(emailFor({})).toStrictEqual({
    method: "POST",
    path: "/emails",
    idempotencyKey:
      "waitlist.confirm/b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72",
    body: {
      from: "Waiting list <hello@example.test>",
      to: ["ada@example.com"],
      reply_to: ["support@nech.ai"],
      subject: "Confirm your place on the Nech waiting list",
      text: [
        "Someone asked to add ada@example.com to the Nech waiting list.",
        "If you confirm, you get news about Nech from Comonad Limited and your invitation to sign up. You can unsubscribe any time.",
        "Agents chosen on the form: Claude Code, Codex.",
        'Open this page and press "Confirm my address":\nhttps://site.test/waitlist/confirm?token=v1.sealed',
        "The link works for 24 hours. If you did not ask for this, ignore this email and you do not join the list.",
        "Comonad Limited. Registered in England and Wales, number 15713725. Registered office: 71-75 Shelton Street, Covent Garden, London WC2H\u00a09JQ.",
      ].join("\n\n"),
      html: [
        "<p>Someone asked to add ada@example.com to the Nech waiting list.</p>",
        "<p>If you confirm, you get news about Nech from Comonad Limited and your invitation to sign up. You can unsubscribe any time.</p>",
        "<p>Agents chosen on the form: Claude Code, Codex.</p>",
        '<p><a href="https://site.test/waitlist/confirm?token=v1.sealed">Open this page and press &quot;Confirm my address&quot;</a></p>',
        "<p>The link works for 24 hours. If you did not ask for this, ignore this email and you do not join the list.</p>",
        "<p>Comonad Limited. Registered in England and Wales, number 15713725. Registered office: 71-75 Shelton Street, Covent Garden, London WC2H\u00a09JQ.</p>",
      ].join("\n"),
    },
  });

  const hostile = buildConfirmationEmail({
    from: "Waiting list <hello@example.test>",
    confirmUrl: 'https://site.test/?a=1&b="><script>',
    claim: { ...claim, email: "o'b&<i>@example.com", agents: [] },
  });
  expect(hostile.body).toMatchObject({
    text: expect.stringContaining(
      "add o'b&<i>@example.com to the Nech waiting list.",
    ),
    html: [
      "<p>Someone asked to add o&#39;b&amp;&lt;i&gt;@example.com to the Nech waiting list.</p>",
      "<p>If you confirm, you get news about Nech from Comonad Limited and your invitation to sign up. You can unsubscribe any time.</p>",
      "<p>Agents chosen on the form: none.</p>",
      '<p><a href="https://site.test/?a=1&amp;b=&quot;&gt;&lt;script&gt;">Open this page and press &quot;Confirm my address&quot;</a></p>',
      "<p>The link works for 24 hours. If you did not ask for this, ignore this email and you do not join the list.</p>",
      "<p>Comonad Limited. Registered in England and Wales, number 15713725. Registered office: 71-75 Shelton Street, Covent Garden, London WC2H\u00a09JQ.</p>",
    ].join("\n"),
  });

  expect(plan({ claim: { ...claim, agents: [] } })[0]?.body).toStrictEqual({
    email: "ada@example.com",
    segments: [{ id: "segment-1" }],
    topics: [{ id: "topic-1", subscription: "opt_in" }],
    properties: { ...consentRecord, waitlist_agents: "none" },
  });
});
