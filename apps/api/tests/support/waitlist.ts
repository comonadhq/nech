import { afterAll } from "bun:test";
import { createSecretCipher, type SecretEnvelope } from "@nech/auth";
import type { WaitlistSignupRequest } from "@nech/contracts";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import type { ResendCall, WaitlistClaim } from "@nech/protocols";
import {
  createLocalRateLimiter,
  createProcessRuntime,
  createRlsProcessLayer,
  EgressFetchError,
  isRecord,
} from "@nech/runtime";
import { createApiApp, type ApiAppDeps } from "../../src/main";
import type { ResendAnswer, WaitlistService } from "../../src/waitlist";

export const NOW = Date.parse("2026-12-23T10:00:00.000Z");
export const DAY_MS = 86_400_000;
export const SITE = "https://site.test";
export const SIGNUP = "/v1/waitlist";
export const CONFIRM = "/v1/waitlist/confirm";
export const API_KEY = "re_test_0123456789abcdef";
export const ENV = {
  NECH_RESEND_API_KEY: API_KEY,
  NECH_WAITLIST_FROM: "Waiting list <hello@example.test>",
  NECH_WAITLIST_SEGMENT_ID: "segment-1",
  NECH_WAITLIST_NEWS_TOPIC_ID: "topic-1",
};
export const form: WaitlistSignupRequest = {
  email: "Ada@Example.com",
  agents: ["claude-code", "codex"],
  formVersion: "2026-12-23",
  website: "",
};
export const claim: WaitlistClaim = {
  email: "ada@example.com",
  agents: form.agents,
  formVersion: form.formVersion,
  submittedAtMs: NOW,
};
export const READ = "GET /contacts/ada%40example.com";
export const READ_NEWS = `${READ}/topics?limit=100`;
export const EVENT = "POST /events/send";
export const CREATE_PLAN = [READ, "POST /contacts", EVENT];
export const UPDATE_PLAN = [
  READ,
  "POST /contacts/ada%40example.com/segments/segment-1",
  "PATCH /contacts/ada%40example.com/topics",
  "PATCH /contacts/ada%40example.com",
  EVENT,
];
export const UNAVAILABLE = { status: 503, reply: { status: "unavailable" } };
export const SITE_HEADERS = {
  "access-control-allow-origin": SITE,
  "cache-control": "no-store",
  "content-type": "application/json",
  vary: "Origin",
  "x-robots-tag": "noindex",
};

export const cipher = createSecretCipher({
  activeKeyId: "k1",
  keys: new Map([["k1", Buffer.alloc(32, 7)]]),
});

export const accepted = (): ResendAnswer => ({
  status: 200,
  body: { id: "stub" },
});
export const broken = (): ResendAnswer => ({
  status: 500,
  body: { name: "error" },
});
export const busyKey = (): ResendAnswer => ({
  status: 409,
  body: { name: "concurrent_idempotent_requests" },
});
export const changedBody = (): ResendAnswer => ({
  status: 409,
  body: { name: "invalid_idempotent_request" },
});
export const unreadable = (): ResendAnswer => ({ status: 200, body: null });
export const cutOff = (): ResendAnswer => {
  throw new Error("socket closed");
};
export const failEgress =
  (failure: EgressFetchError["failure"]) => (): ResendAnswer => {
    throw new EgressFetchError(failure);
  };

function storedProperties({ body }: ResendCall) {
  const written = isRecord(body) ? body.properties : undefined;
  return Object.fromEntries(
    Object.entries(isRecord(written) ? written : {}).map(([key, value]) => [
      key,
      { value, type: typeof value },
    ]),
  );
}

export class FakeResend {
  readonly calls: ResendCall[] = [];
  readonly delivered: ResendCall[] = [];
  contact: Readonly<Record<string, unknown>> | undefined;
  hasLeft = false;
  newsChoice = "opt_in";
  answer = (_index: number, apply: () => ResendAnswer) => apply();
  readonly service: WaitlistService = {
    from: ENV.NECH_WAITLIST_FROM,
    destination: { segmentId: "segment-1", newsTopicId: "topic-1" },
    send: async (call) => {
      const index = this.calls.push(call) - 1;
      return this.answer(index, () => this.apply(call));
    },
  };

  labels(from = 0): string[] {
    return this.calls
      .slice(from)
      .map(({ method, path }) => `${method} ${path}`);
  }

  private apply(call: ResendCall): ResendAnswer {
    if (call.idempotencyKey !== undefined) return this.deliver(call);
    if (call.method !== "GET") {
      this.contact = { ...this.contact, ...storedProperties(call) };
      if (isRecord(call.body) && call.body.unsubscribed === false)
        this.hasLeft = false;
      if (call.path.endsWith("/topics")) this.newsChoice = "opt_in";
      return accepted();
    }
    if (call.path.endsWith("/topics?limit=100"))
      return {
        status: 200,
        body: {
          object: "list",
          has_more: false,
          data: [{ id: "topic-1", subscription: this.newsChoice }],
        },
      };
    return this.contact === undefined
      ? { status: 404, body: { name: "not_found" } }
      : {
          status: 200,
          body: {
            object: "contact",
            unsubscribed: this.hasLeft,
            properties: this.contact,
          },
        };
  }

  private deliver(call: ResendCall): ResendAnswer {
    const earlier = this.delivered.find(
      ({ idempotencyKey }) => idempotencyKey === call.idempotencyKey,
    );
    if (earlier === undefined) this.delivered.push(call);
    return Bun.deepEquals((earlier ?? call).body, call.body)
      ? accepted()
      : changedBody();
  }
}

export function createApiFactory() {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  afterAll(async () => {
    await runtime.dispose();
    await db.close();
  });
  return function createApi(overrides: Partial<ApiAppDeps>) {
    const clock = { now: NOW };
    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: { verify: async () => Promise.reject(new Error("unused")) },
      secretCipher: cipher,
      websiteOrigin: SITE,
      sharedLimiter: createLocalRateLimiter({ maxEntries: 4_096 }),
      trustProxy: true,
      now: () => new Date(clock.now),
      ...overrides,
    });
    async function post(path: string, body: BodyInit, ip = "203.0.113.10") {
      const response = await app.request(path, {
        method: "POST",
        headers: { origin: SITE, "fly-client-ip": ip },
        body,
      });
      const reply: unknown = await response.json();
      const headers = Object.fromEntries(response.headers);
      return { status: response.status, headers, reply };
    }
    const signup = (
      changes: Partial<WaitlistSignupRequest> = {},
      ip?: string,
    ) => post(SIGNUP, JSON.stringify({ ...form, ...changes }), ip);
    const confirm = (token: string) => post(CONFIRM, JSON.stringify({ token }));
    return { app, clock, post, signup, confirm };
  };
}

export function linkToken(call: ResendCall | undefined): string {
  const link = /https:\/\/site\.test\/waitlist\/confirm\?token=([\w.-]+)/;
  const token = link.exec(JSON.stringify(call?.body))?.[1];
  if (token === undefined) throw new Error("the email has no confirm link");
  return token;
}

export function encodeEnvelope(
  sealed: { ok: true; value: SecretEnvelope } | { ok: false },
): string {
  if (!sealed.ok) throw new Error("the test claim was not sealed");
  const { keyId, iv, authTag, ciphertext } = sealed.value;
  const bytes = Buffer.concat([iv, authTag, ciphertext]);
  return `v1.${keyId}.${bytes.toString("base64url")}`;
}
