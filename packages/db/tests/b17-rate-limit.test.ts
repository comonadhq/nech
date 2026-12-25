import { expect, test } from "bun:test";
import { gcraDecide } from "@nech/domain";
import type postgres from "postgres";
import { first, fixture } from "./b17-schema-counts.test";

test("[control:b17-rate-sql] the three buckets match 3000 seeded steps and preserve committed charges across command failure", () =>
  fixture(async (f) => {
    const start = Date.UTC(2026, 11, 16);
    const c = await f.joinContact();
    const limits = { request: 60, message: 30, picture: 300 };
    for (const [bucket, limit] of Object.entries(limits)) {
      const interval = 60000 / limit;
      async function charge(tx: postgres.TransactionSql, nowMs: number) {
        return first(
          await tx<
            { allowed: boolean; retry: number }[]
          >`select allowed,retry_after_ms::int as retry from private.consume_contact_rate(${f.ws},${c.id},${bucket},${new Date(nowMs)})`,
        );
      }
      await expect(
        f.runtime.begin(async (tx) => {
          expect(await charge(tx, start)).toEqual({ allowed: true, retry: 0 });
          throw new Error("rollback charge");
        }),
      ).rejects.toThrow("rollback charge");
      expect(
        await f.admin`select tat from private.contact_rate_limits where contact_id=${c.id} and bucket=${bucket}`,
      ).toHaveLength(0);
      const concurrent = await Promise.all(
        Array.from({ length: limit }, () =>
          f.runtime.begin((tx) => charge(tx, start)),
        ),
      );
      expect(concurrent).toEqual(
        Array.from({ length: limit }, () => ({ allowed: true, retry: 0 })),
      );
      await expect(
        f.tenant(async (tx) => await tx`select 1/0`, c.principal),
      ).rejects.toMatchObject({ code: "22012" });
      expect(await f.runtime.begin((tx) => charge(tx, start))).toEqual({
        allowed: false,
        retry: interval,
      });
      expect(await f.runtime.begin((tx) => charge(tx, start - 1))).toEqual({
        allowed: false,
        retry: interval + 1,
      });
      let nowMs = start,
        tatMs = start + 60000,
        seed = 1742;
      await f.runtime.begin(async (tx) => {
        for (let i = 0; i < 1000; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          nowMs += (seed % (interval * 2)) - interval / 4;
          const decision = gcraDecide({
            tatMs,
            nowMs,
            policy: { limit, windowMs: 60000 },
          });
          expect(await charge(tx, nowMs)).toEqual({
            allowed: decision.allowed,
            retry: decision.allowed ? 0 : decision.retryAfterMs,
          });
          if (decision.allowed) tatMs = decision.nextTatMs;
        }
      });
      expect(
        first(
          await f.admin`select tat from private.contact_rate_limits where contact_id=${c.id} and bucket=${bucket}`,
        ).tat,
      ).toEqual(new Date(tatMs));
    }
  }));
