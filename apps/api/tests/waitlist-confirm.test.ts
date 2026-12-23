import { expect, test } from "bun:test";
import { parseWorkspaceId } from "@nech/auth";
import { AGENT_PRESET_SLUGS, WAITLIST_LIMITS } from "@nech/contracts";
import { createLogger } from "@nech/observability/logger";
import {
  createEgressFetch,
  EgressFetchError,
  EgressTimeout,
  operationalSecretSentinels,
  type sendPinned,
} from "@nech/runtime";
import { Effect } from "effect";
import { createWaitlistServiceFromEnv, RESEND_EGRESS } from "../src/waitlist";
import { openWaitlistToken, sealWaitlistToken } from "../src/waitlist-token";
import {
  API_KEY,
  broken,
  busyKey,
  cipher,
  claim,
  CREATE_PLAN,
  createApiFactory,
  cutOff,
  DAY_MS,
  encodeEnvelope,
  ENV,
  EVENT,
  FakeResend,
  linkToken,
  NOW,
  READ,
  READ_NEWS,
  UNAVAILABLE,
  UPDATE_PLAN,
} from "./support/waitlist";

const createApi = createApiFactory();

test("[control:waitlist-double-opt-in] only a press on Confirm with a sealed link under 24 hours old writes a Contact", async () => {
  const resend = new FakeResend();
  const api = createApi({ waitlist: resend.service });
  expect((await api.signup()).reply).toEqual({ status: "check_email" });
  expect(resend.labels()).toEqual(["POST /emails"]);
  const token = linkToken(resend.calls[0]);
  const replaceAt = (at: number) =>
    `${token.slice(0, at)}${token[at] === "A" ? "B" : "A"}${token.slice(at + 1)}`;
  for (let at = 0; at < token.length; at += 1)
    expect([at, openWaitlistToken(cipher, replaceAt(at), NOW)]).toEqual([
      at,
      null,
    ]);

  const workspace = parseWorkspaceId(crypto.randomUUID());
  if (!workspace.ok) throw new Error("invalid test workspace");
  const bytes = Buffer.from(JSON.stringify(claim));
  const retired = Buffer.from(JSON.stringify({ ...claim, formVersion: "1" }));
  const otherPurpose = cipher.sealMcpEventSecret(bytes, {
    workspaceId: workspace.value,
    subscriptionId: "subscription",
    slot: "current",
  });
  const current = encodeEnvelope(cipher.sealWaitlistClaim(bytes));
  expect(openWaitlistToken(cipher, current, NOW)).toEqual(claim);
  for (const refused of [
    replaceAt(token.length - 1),
    encodeEnvelope(otherPurpose),
    encodeEnvelope(cipher.sealWaitlistClaim(retired)),
  ])
    expect(await api.confirm(refused)).toMatchObject({
      status: 410,
      reply: { status: "link_expired" },
    });
  expect(await api.confirm("")).toMatchObject({
    status: 400,
    reply: { status: "invalid_request" },
  });
  api.clock.now = NOW + DAY_MS;
  expect((await api.confirm(token)).status).toBe(410);
  expect(resend.calls).toHaveLength(1);

  api.clock.now = NOW + DAY_MS - 1;
  expect(await api.confirm(token)).toMatchObject({
    status: 200,
    reply: { status: "confirmed", agents: ["claude-code", "codex"] },
  });
  expect(resend.labels(1)).toEqual(CREATE_PLAN);
});

test("[control:waitlist-confirm-retry] the first refused call stops the plan, and a retry repeats only what the marker does not cover", async () => {
  const token = sealWaitlistToken(cipher, claim);
  const failures = [CREATE_PLAN, UPDATE_PLAN].flatMap((plan) =>
    plan.flatMap((_call, failedAt) => [
      { plan, failedAt, applied: failedAt },
      { plan, failedAt, applied: failedAt + 1 },
    ]),
  );
  for (const { plan, failedAt, applied } of failures) {
    const resend = new FakeResend();
    if (plan === UPDATE_PLAN) resend.contact = {};
    const api = createApi({ waitlist: resend.service });
    resend.answer = (index, apply) => {
      if (index !== failedAt) return apply();
      if (applied === failedAt) return broken();
      apply();
      return cutOff();
    };
    expect(await api.confirm(token)).toMatchObject(UNAVAILABLE);
    expect(resend.labels()).toEqual(plan.slice(0, failedAt + 1));

    const markerStored = applied >= plan.length - 1;
    const retry = markerStored ? [READ, READ_NEWS, EVENT] : plan;
    expect((await api.confirm(token)).status).toBe(200);
    expect(resend.labels(failedAt + 1)).toEqual(retry);

    const before = resend.calls.length;
    resend.answer = (index, apply) =>
      index > before + 1 ? busyKey() : apply();
    expect((await api.confirm(token)).status).toBe(200);
    expect(resend.labels(before)).toEqual([READ, READ_NEWS, EVENT]);
    expect(resend.delivered).toHaveLength(1);
  }
});

test("[control:waitlist-vendor-failure] each vendor failure answers unavailable once and logs no address, token or key", async () => {
  const token = sealWaitlistToken(cipher, claim);
  const secrets = `${claim.email} ${API_KEY} ${token}`;
  const refuse = (status: number, name: string) => async () =>
    Response.json({ name }, { status });
  const lose = (error: Error) => async () => Promise.reject(error);
  const timeout = new EgressFetchError(new EgressTimeout({ phase: "total" }));
  for (const [fetchResend, status, error] of [
    [refuse(429, "rate_limit_exceeded"), 429, "rate_limit_exceeded"],
    [refuse(429, "daily_quota_exceeded"), 429, "daily_quota_exceeded"],
    [refuse(500, "application_error"), 500, "application_error"],
    [refuse(401, secrets), 401, "unreadable"],
    [async () => new Response("<html>"), 200, "unreadable"],
    [lose(timeout), 0, "EgressTimeout"],
    [lose(new Error(secrets)), 0, "no_answer"],
  ] as const) {
    let sent = 0;
    const lines: string[] = [];
    const api = createApi({
      waitlist: createWaitlistServiceFromEnv(ENV, async () => {
        sent += 1;
        return fetchResend();
      }),
      logger: createLogger({
        service: "api",
        sink: (line) => lines.push(line),
        scrub: (value) => value,
      }),
    });
    expect(await api.signup()).toMatchObject(UNAVAILABLE);
    expect(await api.confirm(token)).toMatchObject(UNAVAILABLE);
    expect(sent).toBe(2);
    const warnings = lines.filter((line) => line.includes('"warn"'));
    expect(warnings).toHaveLength(2);
    for (const line of warnings)
      expect(JSON.parse(line)).toMatchObject({ fields: { status, error } });
    for (const secret of [
      claim.email,
      encodeURIComponent(claim.email),
      API_KEY,
      token,
    ])
      expect(lines.join("\n")).not.toContain(secret);
  }
  expect(operationalSecretSentinels(ENV)).toEqual([API_KEY]);
});

test("[control:waitlist-request-headers] each Resend request has the key, a fixed User-Agent and a JSON type only with a body", async () => {
  const sent: unknown[] = [];
  const send: typeof sendPinned = (pinned, { method, headers, body }) => {
    const { pathname } = pinned.destination;
    sent.push([`${method} ${pathname}`, headers, body !== undefined]);
    const answer = { object: "contact", properties: {} };
    return Effect.succeed({
      status: 200,
      headers: {},
      body: Buffer.from(JSON.stringify(answer)),
    });
  };
  const hosts: string[] = [];
  const lookup = async (host: string) => {
    hosts.push(host);
    return [{ address: "8.8.8.8", family: 4 }];
  };
  const fetchResend = createEgressFetch([RESEND_EGRESS], { lookup, send });
  const api = createApi({
    waitlist: createWaitlistServiceFromEnv(ENV, fetchResend),
  });
  await api.signup();
  await api.confirm(sealWaitlistToken(cipher, claim));

  const bare = {
    authorization: `Bearer ${API_KEY}`,
    "user-agent": "waiting-list/1.0",
  };
  const json = { ...bare, "content-type": "application/json" };
  const keyed = { ...json, "idempotency-key": expect.any(String) };
  const [read, segment, topics, contact, event] = UPDATE_PLAN;
  expect(sent).toEqual([
    ["POST /emails", keyed, true],
    [read, bare, false],
    [segment, bare, false],
    [topics, json, true],
    [contact, json, true],
    [event, keyed, true],
  ]);
  expect(new Set(hosts)).toEqual(new Set(["api.resend.com"]));
  expect(RESEND_EGRESS).toMatchObject({
    socketTimeoutMs: 5_000,
    totalTimeoutMs: 5_000,
  });
});

test("a claim with the longest address and every agent fits in one sealed link", () => {
  const labels = ["b".repeat(63), "c".repeat(63), "d".repeat(57), "com"];
  const email = `${"a".repeat(64)}@${labels.join(".")}`;
  expect(email).toHaveLength(WAITLIST_LIMITS.emailCharacters);
  const longest = { ...claim, email, agents: AGENT_PRESET_SLUGS };
  const token = sealWaitlistToken(cipher, longest);
  expect(openWaitlistToken(cipher, token, NOW)).toEqual(longest);
});

test("[control:waitlist-left-person] an old link never tells a person who left that they are on the list, and a new link brings them back", async () => {
  const resend = new FakeResend();
  const api = createApi({ waitlist: resend.service });
  const link = (submittedAtMs: number) =>
    sealWaitlistToken(cipher, { ...claim, submittedAtMs });
  expect((await api.confirm(link(NOW))).status).toBe(200);

  const pressOldLinks = async () => {
    const before = resend.calls.length;
    for (const submittedAtMs of [NOW, NOW - 1])
      expect(await api.confirm(link(submittedAtMs))).toMatchObject({
        status: 410,
        reply: { status: "link_expired" },
      });
    return resend.labels(before);
  };
  resend.newsChoice = "opt_out";
  expect(await pressOldLinks()).toEqual([READ, READ_NEWS, READ, READ_NEWS]);
  resend.hasLeft = true;
  expect(await pressOldLinks()).toEqual([READ, READ]);

  const before = resend.calls.length;
  api.clock.now = NOW + 1;
  expect((await api.confirm(link(NOW + 1))).status).toBe(200);
  expect(resend.labels(before)).toEqual(UPDATE_PLAN);
  expect([resend.hasLeft, resend.newsChoice]).toEqual([false, "opt_in"]);

  resend.answer = (_index, apply) => {
    const answer = apply();
    return resend.labels().at(-1) === READ_NEWS ? broken() : answer;
  };
  expect(await api.confirm(link(NOW + 1))).toMatchObject(UNAVAILABLE);
  expect(resend.labels().at(-1)).toBe(READ_NEWS);
});
