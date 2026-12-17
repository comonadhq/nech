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

test("validateResidency enforces DATABASE_DIRECT_URL and verified Supabase project-ref hosts", () => {
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      DATABASE_DIRECT_URL:
        "postgresql://postgres:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "DATABASE_DIRECT_URL",
      reason: "region_outside_allow_list",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      DATABASE_DIRECT_URL: "https://aws-0-eu-west-2.pooler.supabase.com",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "DATABASE_DIRECT_URL",
      reason: "invalid_url",
    },
  });
  const poolerBound = validateResidency({
    NECH_RESIDENCY_ENFORCE: "true",
    DATABASE_URL:
      "postgresql://nech_runtime.abcdefghijklmnopqrst:secret@aws-0-eu-west-2.pooler.supabase.com:6543/postgres",
    DATABASE_DIRECT_URL:
      "postgresql://postgres:direct-secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    NECH_STORAGE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  });
  expect(poolerBound.ok).toBe(true);
  expect(JSON.stringify(poolerBound)).not.toContain("secret");
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      DATABASE_URL:
        "postgresql://nech_runtime.abcdefghijklmnopqrst:secret@aws-0-eu-west-2.pooler.supabase.com:6543/postgres",
      SUPABASE_URL: "https://zzzzzzzzzzzzzzzzzzzz.supabase.co",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "SUPABASE_URL",
      reason: "region_outside_allow_list",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "SUPABASE_URL",
      reason: "region_outside_allow_list",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NECH_RESIDENCY_SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
      NECH_RESIDENCY_SUPABASE_REGION: "eu-west-2",
      SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
      DATABASE_DIRECT_URL:
        "postgresql://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres",
    }).ok,
  ).toBe(true);
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NECH_RESIDENCY_SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
      NECH_RESIDENCY_SUPABASE_REGION: "us-east-1",
      SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "SUPABASE_URL",
      reason: "region_outside_allow_list",
    },
  });
  const doc = readFileSync(
    new URL("../../../docs/residency.md", import.meta.url),
    "utf8",
  );
  expect(doc).toContain("DATABASE_DIRECT_URL");
  expect(doc).toContain("<project-ref>.supabase.co");
});

test("validateResidency rejects database host query overrides and URL parser bypasses", () => {
  for (const setting of [
    "DATABASE_URL",
    "DATABASE_DIRECT_URL",
    "WORKER_DATABASE_URL",
  ] as const) {
    for (const bypass of [
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?host=db.us-attacker.example.com",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543?host=db.us-attacker.example.com",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?HOST=db.us-attacker.example.com",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?%68ost=db.us-attacker.example.com",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?\thost=db.us-attacker.example.com",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?hostaddr=198.51.100.10",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?service=us-prod",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?servicefile=/tmp/pg",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com#@db.us-attacker.example.com/postgres",
      "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com,db.us-attacker.example.com/postgres",
      "postgres:\t//x@aws-0-eu-west-1.pooler.supabase.com/db://u:pw@evil.example:5432/postgres",
      "postgres:\n//x@aws-0-eu-west-1.pooler.supabase.com/db://u:pw@evil.example:5432/postgres",
      "postgres:/\r/x@aws-0-eu-west-1.pooler.supabase.com/db://u:pw@evil.example:5432/postgres",
      "postgres://x@aws-0-eu-west-1.pooler.supa\tbase.com:5432/postgres",
      "postgresql:///postgres",
    ]) {
      expect(
        validateResidency({
          NECH_RESIDENCY_ENFORCE: "true",
          [setting]: bypass,
        }),
      ).toEqual({
        ok: false,
        error: {
          setting,
          reason: "invalid_url",
        },
      });
    }
    expect(
      validateResidency({
        NECH_RESIDENCY_ENFORCE: "true",
        [setting]:
          "postgresql://postgres:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require",
      }).ok,
    ).toBe(true);
  }
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NODE_ENV: "test",
      DATABASE_URL:
        "postgresql://postgres:secret@127.0.0.1:55322/postgres?host=db.us-attacker.example.com",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "DATABASE_URL",
      reason: "invalid_url",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NODE_ENV: "test",
      DATABASE_URL:
        "postgresql://postgres:secret@db.us-attacker.example.com,local.test/postgres",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "DATABASE_URL",
      reason: "invalid_url",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      DATABASE_URL:
        "postgresql://nech_runtime.abcdefghijklmnopqrst:secret@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?host=db.us-attacker.example.com",
      SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    }).ok,
  ).toBe(false);
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      SUPABASE_URL: "https://eu-west-2.supabase.co/\tpath",
    }),
  ).toEqual({
    ok: false,
    error: {
      setting: "SUPABASE_URL",
      reason: "invalid_url",
    },
  });
  expect(
    validateResidency({
      NECH_RESIDENCY_ENFORCE: "true",
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://postgres:secret@[::1]:55322/postgres",
    }).ok,
  ).toBe(true);
});
