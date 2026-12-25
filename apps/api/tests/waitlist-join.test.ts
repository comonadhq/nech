import { expect, test } from "bun:test";
import { WAITLIST_FORM_VERSION, WAITLIST_LIMITS } from "@nech/contracts";
import type { WaitlistSignupRequest } from "@nech/contracts";
import {
  broken,
  createApiFactory,
  cutOff,
  DAY_MS,
  EVENT,
  FakeResend,
  linkToken,
  NOW,
  READ,
  READ_NEWS,
  SITE_HEADERS,
  UNAVAILABLE,
  UPDATE_PLAN,
} from "./support/waitlist";

const createApi = createApiFactory();
const JOINED = {
  status: 200,
  headers: SITE_HEADERS,
  reply: { status: "joined" },
};
const CREATE = "POST /contacts";
const EMAIL = "POST /emails";
const WRITES = UPDATE_PLAN.slice(1, -1);
const MARKER = { waitlist_submitted_at: { value: NOW, type: "number" } };

function open(resend: FakeResend) {
  const api = createApi({ waitlist: resend.service });
  const join = (
    changes: Partial<WaitlistSignupRequest> = {},
    ip = "203.0.113.10",
  ) => api.signup({ formVersion: WAITLIST_FORM_VERSION, ...changes }, ip);
  return { ...api, join };
}

test("[control:waitlist-join-at-once] a new address joins with one post and no email, and the Contact keeps the consent", async () => {
  const resend = new FakeResend();
  expect(await open(resend).join()).toEqual(JOINED);
  expect(resend.labels()).toEqual([READ, CREATE, EVENT]);
  expect(resend.calls[1]?.body).toEqual({
    email: "ada@example.com",
    segments: [{ id: "segment-1" }],
    topics: [{ id: "topic-1", subscription: "opt_in" }],
    properties: {
      waitlist_submitted_at: NOW,
      waitlist_form_version: WAITLIST_FORM_VERSION,
      waitlist_agents: "claude-code,codex",
    },
  });
});

test("[control:waitlist-join-uniform-reply] a new, a known, a trapped and a returning address get one identical reply", async () => {
  const resend = new FakeResend();
  const api = open(resend);
  expect(await api.join()).toEqual(JOINED);

  const known = resend.calls.length;
  expect(await api.join({ agents: [] })).toEqual(JOINED);
  expect(resend.labels(known)).toEqual([READ, READ_NEWS]);

  const trapped = resend.calls.length;
  expect(await api.join({ website: "https://spam.test" })).toEqual(JOINED);
  expect(resend.labels(trapped)).toEqual([]);

  resend.newsChoice = "opt_out";
  expect(await api.join()).toEqual(JOINED);
  resend.hasLeft = true;
  expect(await api.join()).toEqual(JOINED);

  api.clock.now = NOW + DAY_MS;
  resend.answer = (_index, apply) =>
    resend.labels().at(-1) === EMAIL ? broken() : apply();
  expect(await api.join()).toEqual(JOINED);
  expect(resend.labels().at(-1)).toBe(EMAIL);

  resend.answer = (_index, apply) => apply();
  for (let index = 0; index < WAITLIST_LIMITS.emailsPerDay; index += 1)
    await api.join(
      { formVersion: "2026-12-23", email: `p${index}@example.com` },
      `198.51.100.${index}`,
    );
  expect(await api.join()).toEqual(JOINED);
  expect(resend.labels().at(-1)).toBe(EMAIL);
});

const PEOPLE = {
  unknown: () => {},
  "on another list": (resend: FakeResend) => {
    resend.contact = {};
  },
  "on the list": (resend: FakeResend) => {
    resend.contact = MARKER;
  },
  "without news": (resend: FakeResend) => {
    resend.contact = MARKER;
    resend.newsChoice = "opt_out";
  },
  unsubscribed: (resend: FakeResend) => {
    resend.contact = MARKER;
    resend.hasLeft = true;
  },
};

async function attack(
  forms: readonly ("new" | "first")[],
  prepare: (resend: FakeResend) => void,
) {
  const resend = new FakeResend();
  prepare(resend);
  const api = open(resend);
  const first = { formVersion: "2026-12-23" } as const;
  const replies = [];
  for (const form of forms)
    replies.push(await api.join(form === "new" ? {} : first));
  for (let index = 1; index <= WAITLIST_LIMITS.emailsPerDay + 1; index += 1)
    replies.push(
      await api.join(
        { ...first, email: `p${index}@example.com` },
        `198.51.100.${index}`,
      ),
    );
  return replies;
}

test.each([
  [["new"], 1],
  [["first"], 2],
  [["new", "first"], 2],
  [["first", "new"], 2],
  [["new", "new", "first"], 2],
  [["new", "first", "first"], 3],
] as const)(
  "[control:waitlist-join-no-shared-count] the forms %p with the address of another person never show who that person is",
  async (forms, refusals) => {
    const expected = await attack(forms, PEOPLE.unknown);
    expect(expected.filter(({ status }) => status === 503)).toHaveLength(
      refusals,
    );
    for (const [person, prepare] of Object.entries(PEOPLE))
      expect([person, await attack(forms, prepare)]).toEqual([
        person,
        expected,
      ]);
  },
);

test("[control:waitlist-join-news-read] an unreadable news choice gives unavailable and sends no email", async () => {
  const resend = new FakeResend();
  const api = open(resend);
  await api.join();
  resend.newsChoice = "opt_out";
  const before = resend.calls.length;
  resend.answer = (index, apply) => (index === before + 1 ? broken() : apply());
  expect(await api.join()).toMatchObject(UNAVAILABLE);
  expect(resend.labels(before)).toEqual([READ, READ_NEWS]);
});

test("[control:waitlist-join-left-person] the form alone never brings back a person who left, and the link in the email does", async () => {
  for (const [leave, reads] of [
    ["news", [READ, READ_NEWS]],
    ["contact", [READ]],
  ] as const) {
    const resend = new FakeResend();
    const api = open(resend);
    await api.join();
    if (leave === "news") resend.newsChoice = "opt_out";
    else resend.hasLeft = true;

    const before = resend.calls.length;
    api.clock.now = NOW + 1;
    expect(await api.join()).toEqual(JOINED);
    expect(resend.labels(before)).toEqual([...reads, EMAIL]);
    expect([leave, resend.newsChoice, resend.hasLeft]).toEqual([
      leave,
      leave === "news" ? "opt_out" : "opt_in",
      leave === "contact",
    ]);

    const link = linkToken(resend.calls.at(-1));
    expect((await api.confirm(link)).status).toBe(200);
    expect([resend.newsChoice, resend.hasLeft]).toEqual(["opt_in", false]);
    expect(resend.contact).toMatchObject({
      waitlist_confirmed_at: { value: "2026-12-23T10:00:00.001Z" },
    });
  }
});

test("[control:waitlist-join-known-contact] a Contact of another list joins without a change to its unsubscribe state", async () => {
  const resend = new FakeResend();
  resend.contact = {};
  resend.newsChoice = "opt_out";
  expect(await open(resend).join()).toEqual(JOINED);
  expect(resend.labels()).toEqual([READ, ...WRITES, EVENT]);
  expect(JSON.stringify(resend.calls)).not.toContain("unsubscribed");
  expect(JSON.stringify(resend.calls)).not.toContain("waitlist_confirmed_at");
  expect(resend.newsChoice).toBe("opt_in");

  const gone = new FakeResend();
  gone.contact = {};
  gone.hasLeft = true;
  expect(await open(gone).join()).toEqual(JOINED);
  expect(gone.labels()).toEqual([READ, EMAIL]);
  expect(gone.hasLeft).toBe(true);
});

test("[control:waitlist-join-failure] a refused or lost write gives unavailable, a retry completes it, and a lost Event does not", async () => {
  for (const contact of [undefined, {}]) {
    const plan =
      contact === undefined ? [READ, CREATE, EVENT] : [READ, ...WRITES, EVENT];
    for (const [failedAt, label] of plan.entries())
      for (const isLost of [false, true]) {
        const resend = new FakeResend();
        resend.contact = contact;
        const api = open(resend);
        resend.answer = (index, apply) => {
          if (index !== failedAt) return apply();
          if (!isLost) return broken();
          apply();
          return cutOff();
        };
        const first = await api.join();
        expect(first).toMatchObject(label === EVENT ? JOINED : UNAVAILABLE);
        expect(resend.labels()).toEqual(plan.slice(0, failedAt + 1));
        expect(await api.join()).toEqual(JOINED);
        expect(resend.contact).toMatchObject({
          waitlist_submitted_at: { value: NOW, type: "number" },
        });
      }
  }
});

test("[control:waitlist-join-daily-budget] all networks together send 1,000 posts in one day at most, and then each address gets the same reply", async () => {
  const resend = new FakeResend();
  const api = open(resend);
  const join = (index: number) =>
    api.join(
      { email: `p${index}@example.com` },
      `198.51.${Math.floor(index / 250)}.${index % 250}`,
    );
  resend.answer = () => ({ status: 404, body: { name: "not_found" } });
  for (let index = 0; index < 1_000; index += 1) await join(index);
  const spent = 2_000;
  expect(resend.calls).toHaveLength(spent);
  expect(await join(5_000)).toMatchObject(UNAVAILABLE);
  expect(await join(0)).toMatchObject(UNAVAILABLE);
  api.clock.now = NOW + 13 * 3_600_000;
  expect(await join(5_000)).toMatchObject(UNAVAILABLE);
  expect(resend.calls).toHaveLength(spent);
  api.clock.now = NOW + DAY_MS;
  await join(5_001);
  expect(resend.calls.length).toBeGreaterThan(spent);
});

test("[control:waitlist-old-form] a page that promised an email first still sends it and writes nothing", async () => {
  const resend = new FakeResend();
  const api = open(resend);
  expect((await api.join({ formVersion: "2026-12-23" })).reply).toEqual({
    status: "check_email",
  });
  expect(resend.labels()).toEqual([EMAIL]);
});
