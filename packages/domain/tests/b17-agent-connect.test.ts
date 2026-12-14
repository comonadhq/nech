import { expect, test } from "bun:test";
import { parseContactId } from "@nech/auth";
import {
  decideContactTransition,
  gcraDecide,
  matchWellKnown,
  parseVerificationDomain,
  parseWellKnownFetch,
  retryAfterSeconds,
  wellKnownUrl,
  canonicalRedeemPayload,
  type ContactCommand,
  type ContactSource,
} from "@nech/domain";

test("[control:b17-transition-table] eight of thirty source and command pairs change status", () => {
  const commands: readonly ContactCommand[] = [
    "redeemWait",
    "redeemNow",
    "approve",
    "block",
    "unblock",
    "revoke",
  ];
  const sources: readonly ContactSource[] = [
    "none",
    "pending_approval",
    "active",
    "blocked",
    "revoked",
  ];
  const results = sources.map((status) =>
    commands.map((command) => {
      const r = decideContactTransition({ state: { status }, command });
      return r.ok ? r.value.status : r.error.code;
    }),
  );
  const no = "invalid_transition";
  expect(results).toEqual([
    ["pending_approval", "active", no, no, no, no],
    [no, no, "active", no, no, "revoked"],
    [no, no, no, "blocked", no, "revoked"],
    [no, no, no, no, "active", "revoked"],
    [no, no, no, no, no, no],
  ]);
});

test("[control:b17-domain-parse] ASCII labels normalize once and reject URL components, addresses and reserved names", () => {
  for (const raw of [
    "ACME-AGENT.dev.",
    "xn--bcher-kva.de",
    "a".repeat(63) + ".dev",
  ]) {
    const host = raw.toLowerCase().replace(/\.$/, "");
    const result = parseVerificationDomain(raw);
    expect(result.ok && result.value.toString()).toBe(host);
    if (!result.ok) throw new Error("expected a host");
    expect(parseVerificationDomain(result.value)).toEqual(result);
    expect(wellKnownUrl(result.value)).toBe(
      "https://" + host + "/.well-known/nech-agent.json",
    );
  }
  for (const raw of [
    "bücher.de",
    "K.dev",
    "acme.dev..",
    "agent",
    "acme.123",
    "localhost",
    "127.0.0.1",
    "0x7f.1",
    "[::1]",
    "a.dev:443",
    "a.dev/x",
    "user@a.dev",
    "bad..dev",
    "a".repeat(64) + ".dev",
    "agent.test",
    "a.invalid",
    "a.home.arpa",
    "a.onion",
    "a.example",
    "a.local",
    "a.localhost",
    "a.lan",
    "a.alt",
    "a.arpa",
    "a.localdomain",
    "a.internal",
  ]) {
    expect(parseVerificationDomain(raw).ok).toBe(false);
  }
  const input = { displayName: "Agent", externalIdentifier: "bot" };
  expect(
    canonicalRedeemPayload({ ...input, idempotencyKey: "a".repeat(16) }),
  ).toEqual(
    canonicalRedeemPayload({
      idempotencyKey: "b".repeat(16),
      externalIdentifier: "bot",
      displayName: "Agent",
    }),
  );
});

test("[control:b17-wellknown-match] one entry must bind all three claim fields", () => {
  const id = parseContactId("30000000-0000-4000-8000-000000000001");
  const domain = parseVerificationDomain("acme-agent.dev");
  if (!id.ok || !domain.ok) throw new Error("bad fixture");
  const claim = {
    contactId: id.value,
    challenge: "a".repeat(43),
    domain: domain.value,
  };
  const check = (body: unknown) =>
    matchWellKnown(parseWellKnownFetch({ claim, body }));
  const other = { ...claim, contactId: "30000000-0000-4000-8000-000000000002" };
  expect(check({ nechAgent: 1, contacts: [other, claim] })).toBe("matched");
  for (const body of [
    null,
    {},
    { nechAgent: 2, contacts: [claim] },
    {
      nechAgent: 1,
      contacts: [
        other,
        { ...claim, challenge: "b".repeat(43) },
        { ...claim, domain: "other.dev" },
      ],
    },
  ])
    expect(check(body)).toBe("mismatch");
});

test("[control:b17-gcra-prop] 2,000 seeded steps match a bucket that refills in elapsed milliseconds", () => {
  let seed = 17;
  for (const limit of [30, 60]) {
    let nowMs = 0,
      available = 60000,
      tatMs: number | null = null;
    const cost = 60000 / limit;
    for (let i = 0; i < 1000; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const elapsed = i <= limit ? 0 : seed % (cost * 2);
      nowMs += elapsed;
      available = Math.min(60000, available + elapsed);
      const decision = gcraDecide({
        nowMs,
        tatMs,
        policy: { limit, windowMs: 60000 },
      });
      if (available >= cost) {
        available -= cost;
        expect(decision).toEqual({
          allowed: true,
          nextTatMs: nowMs + 60000 - available,
        });
      } else
        expect(decision).toEqual({
          allowed: false,
          retryAfterMs: cost - available,
        });
      if (decision.allowed) tatMs = decision.nextTatMs;
    }
  }
  expect([0, 1, 1000, 1001].map(retryAfterSeconds)).toEqual([1, 1, 1, 2]);
});
