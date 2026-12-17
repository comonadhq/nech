import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { validateResidency } from "../src/residency";

test("[control:b23-residency-check] enforce regional origins and protect database credentials", () => {
  const env = {
    NECH_RESIDENCY_ENFORCE: "TRUE",
    SUPABASE_URL: "https://eu-west-2.supabase.co",
    NECH_STORAGE_URL: "https://eu-central-1.supabase.co",
    DATABASE_URL:
      "postgresql://alice:private@aws-0-eu-west-1.pooler.supabase.com/db",
    NECH_TRIGGER_API_URL: "https://api.eu.trigger.dev",
    NECH_PUBLIC_APP_URL: "https://app.lhr1.vercel.app",
  };
  const accepted = validateResidency(env);
  expect(accepted.ok).toBe(true);
  expect(JSON.stringify(accepted)).not.toContain("private");
  for (const host of ["localhost", "127.0.0.1", "[::1]", "app.test"]) {
    const local = { ...env, NECH_PUBLIC_APP_URL: "http://" + host };
    expect(validateResidency(local).ok).toBe(false);
    expect(validateResidency({ ...local, NODE_ENV: "test" }).ok).toBe(true);
  }
  expect(
    validateResidency({
      ...env,
      NECH_PUBLIC_APP_URL: "https://app.lhr.fly.dev",
    }).ok,
  ).toBe(true);
  for (const url of [
    "",
    "invalid",
    "https://us-east-1.supabase.co",
    "https://api.eu.trigger.dev.invalid",
    "file://api.eu.trigger.dev/x",
  ]) {
    expect(validateResidency({ ...env, SUPABASE_URL: url }).ok).toBe(false);
    const disabled = validateResidency({
      ...env,
      SUPABASE_URL: url,
      NECH_RESIDENCY_ENFORCE: "false",
    });
    expect(disabled.ok && disabled.value.enforced).toBe(false);
  }
  const doc = readFileSync(
    new URL("../../../docs/residency.md", import.meta.url),
    "utf8",
  );
  for (const name of [
    "Vercel",
    "lhr1",
    "Fly.io",
    "lhr",
    "Supabase",
    "eu-west-2",
    "Trigger.dev",
    "api.eu.trigger.dev",
    "Telegram",
    "Stripe",
  ])
    expect(doc).toContain(name);
});

test("validateResidency enforces UK or EEA hosts and postgres protocol on WORKER_DATABASE_URL", () => {
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      WORKER_DATABASE_URL:
        "postgresql://worker:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "WORKER_DATABASE_URL",
      reason: "region_outside_allow_list",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      WORKER_DATABASE_URL: "https://aws-0-eu-west-2.pooler.supabase.com",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "WORKER_DATABASE_URL",
      reason: "invalid_url",
    },
  });
  const ok = validateResidency({
    NECH_RESIDENCY_ENFORCE: "true",
    WORKER_DATABASE_URL:
      "postgresql://worker:secret@aws-0-eu-west-2.pooler.supabase.com:5432/postgres",
  });
  expect(ok.ok).toBe(true);
  expect(JSON.stringify(ok)).not.toContain("secret");
  expect(ok.ok ? ok.value.origins : []).toEqual([
    {
      setting: "WORKER_DATABASE_URL",
      origin: "postgresql://aws-0-eu-west-2.pooler.supabase.com:5432",
    },
  ]);
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NODE_ENV: "test",
      WORKER_DATABASE_URL:
        "postgresql://worker:secret@127.0.0.1:55322/postgres",
    }).ok,
  ).toBe(true);
});
