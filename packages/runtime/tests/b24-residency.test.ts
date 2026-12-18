import { expect, test } from "bun:test";
import { validateResidency } from "../src/residency";
test("checks each processor host and reports only its origin", () => {
  for (const [setting, host] of Object.entries({
    NECH_AV_SCANNER_URL: "scan.lhr.fly.dev",
    OTEL_EXPORTER_OTLP_ENDPOINT: "logs.lhr1.vercel.app",
    UPSTASH_REDIS_REST_URL: "eu2-cache.upstash.io",
    SENTRY_DSN: "o123.ingest.de.sentry.io",
    AI_GATEWAY_URL: "ai-gateway.vercel.sh",
  })) {
    const check = (url: string, enforced = true) =>
      validateResidency({
        [setting]: url,
        NECH_RESIDENCY_ENFORCE: String(enforced),
      });
    const url =
      "https://" +
      (setting === "SENTRY_DSN" ? "secret@" : "") +
      host +
      "/123?sentry_key=private";
    expect(check(url).ok).toBe(setting !== "AI_GATEWAY_URL");
    expect(check(url, false)).toEqual({
      ok: true,
      value: {
        enforced: false,
        origins: [{ setting, origin: "https://" + host }],
      },
    });
    for (const invalid of [
      "https://" + host + ".invalid",
      "http://" + host,
      "https://" + host + "/\n",
      "https:///" + host,
      "https://" + host + "/?host=outside.test",
    ]) {
      expect(check(invalid).ok).toBe(false);
    }
  }
});

test("[control:b24-residency-vendors] keeps each regional host bound to its processor", () => {
  const valid = {
    NECH_RESIDENCY_ENFORCE: "true",
    NECH_AV_SCANNER_URL: "https://scan.lhr1.vercel.app",
    OTEL_EXPORTER_OTLP_ENDPOINT: "https://logs.lhr.fly.dev",
    UPSTASH_REDIS_REST_URL: "https://eu1-first.upstash.io",
    SENTRY_DSN: "https://key@o7.ingest.de.sentry.io/42",
  };
  expect(validateResidency(valid).ok).toBe(true);
  for (const [setting, url] of Object.entries({
    AI_GATEWAY_URL: valid.NECH_AV_SCANNER_URL,
    SENTRY_DSN: "https://key@o7.ingest.us.sentry.io/42",
    UPSTASH_REDIS_REST_URL: "https://us1-first.upstash.io",
    NECH_AV_SCANNER_URL: valid.UPSTASH_REDIS_REST_URL,
    OTEL_EXPORTER_OTLP_ENDPOINT: "https://logs.iad.fly.dev",
  })) {
    expect(validateResidency({ ...valid, [setting]: url })).toEqual({
      ok: false,
      error: { setting, reason: "region_outside_allow_list" },
    });
  }
});

test("validateResidency checks TRIGGER_API_URL alongside NECH_TRIGGER_API_URL", () => {
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      TRIGGER_API_URL: "https://api.eu.trigger.dev",
    }).ok,
  ).toBe(true);
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      TRIGGER_API_URL: "https://api.trigger.dev",
    }),
  ).toEqual({
    ok: false,
    error: { setting: "TRIGGER_API_URL", reason: "region_outside_allow_list" },
  });
});
