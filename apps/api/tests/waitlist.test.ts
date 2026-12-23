import { expect, test } from "bun:test";
import { WAITLIST_LIMITS } from "@nech/contracts";
import {
  createFallbackRateLimiter,
  createLocalRateLimiter,
  EgressDnsError,
  EgressTimeout,
  EgressTransportError,
  RedirectRefused,
  ResponseBodyTooLarge,
} from "@nech/runtime";
import { createApiServerFromEnv } from "../src/main";
import { createDrainState, startDrain } from "../src/readiness";
import {
  createWaitlistServiceFromEnv,
  parseWebsiteOrigin,
} from "../src/waitlist";
import {
  accepted,
  broken,
  busyKey,
  changedBody,
  CONFIRM,
  createApiFactory,
  cutOff,
  DAY_MS,
  ENV,
  failEgress,
  FakeResend,
  form,
  linkToken,
  NOW,
  SIGNUP,
  SITE,
  SITE_HEADERS,
  UNAVAILABLE,
  unreadable,
} from "./support/waitlist";

const HOUR_MS = 3_600_000;

const createApi = createApiFactory();

test("[control:waitlist-uniform-reply] with the first form, new, known, trapped and repeated sign-ups get one identical reply", async () => {
  const resend = new FakeResend();
  const api = createApi({ waitlist: resend.service });
  const first = await api.signup();
  expect(first).toEqual({
    status: 202,
    headers: SITE_HEADERS,
    reply: { status: "check_email" },
  });
  await api.confirm(linkToken(resend.calls[0]));
  const confirmedCalls = resend.calls.length;
  expect(await api.signup()).toEqual(first);
  expect(await api.signup({ agents: [] })).toEqual(first);
  expect(await api.signup({ website: "https://spam.test" })).toEqual(first);
  resend.answer = busyKey;
  expect(await api.signup()).toEqual(first);
  api.clock.now = NOW + DAY_MS;
  resend.answer = accepted;
  expect(await api.signup()).toEqual(first);

  const key = resend.calls[0]?.idempotencyKey;
  expect(
    resend.calls.slice(confirmedCalls).map((call) => call.idempotencyKey),
  ).toEqual([key, key, key, key]);
  expect(resend.delivered.map(({ path }) => path)).toEqual([
    "/emails",
    "/events/send",
  ]);
});

test("[control:waitlist-ip-budget] a Redis outage still limits each network before the body read, with separate budgets", async () => {
  const down = async () => Promise.reject(new Error("redis is down"));
  const local = createLocalRateLimiter({ maxEntries: 64 });
  const resend = new FakeResend();
  const api = createApi({
    waitlist: resend.service,
    sharedLimiter: createFallbackRateLimiter(
      { hit: down, peek: down },
      local,
      () => {},
    ),
  });
  for (const [path, budget] of [
    [SIGNUP, 10],
    [CONFIRM, 30],
  ] as const) {
    for (let host = 1; host <= budget; host += 1)
      expect((await api.post(path, "{", `2001:db8:1:2::${host}`)).status).toBe(
        400,
      );
    let reads = 0;
    const unread = new ReadableStream<Uint8Array>(
      { pull: () => void (reads += 1) },
      { highWaterMark: 0 },
    );
    expect(await api.post(path, unread, "2001:db8:1:2:f::1")).toEqual({
      status: 429,
      headers: { ...SITE_HEADERS, "retry-after": "3600" },
      reply: { status: "rate_limited" },
    });
    expect(reads).toBe(0);
    expect((await api.post(path, "{", "2001:db8:1:3::1")).status).toBe(400);
  }

  const direct = createApi({ waitlist: resend.service, trustProxy: false });
  for (let host = 1; host <= 11; host += 1)
    expect([
      host,
      (await direct.post(SIGNUP, "{", `198.51.100.${host}`)).status,
    ]).toEqual([host, host <= 10 ? 400 : 429]);

  const body = JSON.stringify(form).padEnd(WAITLIST_LIMITS.bodyBytes);
  expect((await api.post(SIGNUP, `${body} `)).status).toBe(400);
  expect(resend.calls).toEqual([]);
  expect((await api.post(SIGNUP, body)).status).toBe(202);
});

test("[control:waitlist-daily-budget] each email that Resend can have accepted uses the daily budget, and a full budget calls no vendor", async () => {
  const resend = new FakeResend();
  const api = createApi({ waitlist: resend.service });
  const signup = async (index: number) =>
    api.signup({ email: `p${index}@example.com` }, `198.51.100.${index}`);
  for (const answer of [
    changedBody,
    busyKey,
    failEgress(new EgressDnsError({ phase: "lookup" })),
    failEgress(new RedirectRefused({ status: 302 })),
  ]) {
    resend.answer = answer;
    await signup(201);
    await signup(202);
  }

  const lostAnswers = [
    cutOff,
    failEgress(new EgressTimeout({ phase: "total" })),
    failEgress(new EgressTransportError({ reason: "socket closed" })),
    failEgress(new ResponseBodyTooLarge({ maxBytes: 65_536 })),
    unreadable,
    broken,
  ];
  for (let index = 1; index < 80; index += 1) {
    const lose = lostAnswers[index % 7];
    resend.answer = (_call, apply) => {
      const answer = apply();
      return lose?.() ?? answer;
    };
    const status = lose === undefined ? 202 : 503;
    expect([index, (await signup(index)).status]).toEqual([index, status]);
  }
  resend.answer = (_call, apply) => apply();
  expect((await signup(1)).status).toBe(202);
  expect(resend.delivered).toHaveLength(79);
  expect((await signup(80)).status).toBe(202);

  const sent = resend.calls.length;
  expect(await signup(81)).toMatchObject(UNAVAILABLE);
  expect(resend.calls).toHaveLength(sent);
  expect(resend.delivered).toHaveLength(80);
  api.clock.now = NOW + 13 * HOUR_MS;
  expect(await signup(81)).toMatchObject(UNAVAILABLE);
  expect(resend.calls).toHaveLength(sent);
  api.clock.now = NOW + DAY_MS;
  expect((await signup(82)).status).toBe(202);
});

test("[control:waitlist-origin] only the website origin is served, and each reply varies by Origin", async () => {
  const resend = new FakeResend();
  const charge = async () => Promise.reject(new Error("limiter was charged"));
  const drain = createDrainState();
  const closed = createApi({
    waitlist: resend.service,
    sharedLimiter: { hit: charge, peek: charge },
    drain,
  });
  const ask = async (path: string, method: string, origin?: string) => {
    const headers = origin === undefined ? {} : { origin };
    const response = await closed.app.request(path, { method, headers });
    return [response.status, Object.fromEntries(response.headers)];
  };
  const { "access-control-allow-origin": _site, ...refused } = SITE_HEADERS;
  const { "content-type": _json, ...empty } = SITE_HEADERS;
  for (const path of [SIGNUP, CONFIRM]) {
    for (const origin of [
      undefined,
      "null",
      "http://site.test",
      `${SITE}.elsewhere.test`,
    ])
      for (const method of ["POST", "OPTIONS"])
        expect(await ask(path, method, origin)).toEqual([403, refused]);
    expect(await ask(path, "OPTIONS", SITE)).toEqual([
      204,
      {
        ...empty,
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "Content-Type",
      },
    ]);
  }
  await startDrain(drain, 0);
  const drained = { connection: "close", "retry-after": "1" };
  for (const path of [SIGNUP, CONFIRM])
    for (const method of ["POST", "OPTIONS"]) {
      expect(await ask(path, method, SITE)).toEqual([
        503,
        { ...SITE_HEADERS, ...drained },
      ]);
      expect(await ask(path, method, "null")).toEqual([
        503,
        { ...refused, ...drained },
      ]);
    }
  expect(resend.calls).toEqual([]);

  const open = createApi({ waitlist: resend.service });
  resend.answer = broken;
  for (const [path, body, status] of [
    [SIGNUP, "{", 400],
    [SIGNUP, JSON.stringify(form), 503],
    [CONFIRM, JSON.stringify({ token: "v1.k1.forged" }), 410],
  ] as const)
    expect(await open.post(path, body)).toMatchObject({
      status,
      headers: SITE_HEADERS,
    });

  expect(parseWebsiteOrigin({})).toBe("https://nech.ai");
  expect(parseWebsiteOrigin({ NECH_WEBSITE_ORIGIN: SITE })).toBe(SITE);
  expect(() =>
    parseWebsiteOrigin({
      NECH_WEBSITE_ORIGIN: "http://site.test",
      NODE_ENV: "production",
    }),
  ).toThrow("NECH_WEBSITE_ORIGIN must use https://");
});

test("[control:waitlist-not-open] no Resend values keep the list closed, and a part of them stops the API start", async () => {
  const charge = async () => Promise.reject(new Error("limiter was charged"));
  const api = createApi({
    waitlist: createWaitlistServiceFromEnv({}),
    sharedLimiter: { hit: charge, peek: charge },
  });
  for (const reply of [await api.signup(), await api.confirm("x")])
    expect(reply).toEqual({
      status: 503,
      headers: SITE_HEADERS,
      reply: { status: "not_open" },
    });

  const serverEnv = {
    DATABASE_URL: "postgres://localhost/test",
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
    NECH_SECRET_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
    NECH_WEBSITE_ORIGIN: SITE,
  };
  for (const missing of Object.keys(ENV))
    expect(() =>
      createApiServerFromEnv({ ...serverEnv, ...ENV, [missing]: " " }),
    ).toThrow(`missing ${missing}`);
  for (const [values, status] of [
    [{}, 503],
    [ENV, 410],
  ] as const) {
    const handle = createApiServerFromEnv({ ...serverEnv, ...values });
    const response = await handle.app.request(CONFIRM, {
      method: "POST",
      headers: { origin: SITE },
      body: JSON.stringify({ token: "v1.k1.forged" }),
    });
    await handle.close();
    expect(response.status).toBe(status);
  }
});
