import { expect, test } from "bun:test";
import type postgres from "postgres";
import { first, fixture, hash, type Fixture } from "./b17-schema-counts.test";
import { telegram, delivery, claimDelivery } from "./b20-adapters-sql.test";
import { append } from "./b20-auth-mode-sql.test";

async function overlap<T>(
  f: Fixture,
  holder: postgres.TransactionSql,
  start: () => Promise<T>,
) {
  const { pid } = first(
    await holder<{ pid: number }[]>`select pg_backend_pid() pid`,
  );
  const pending = start();
  let settled = false;
  const blocked = async () => {
    while (settled === false) {
      const { waiting } = first(
        await f.admin<
          { waiting: boolean }[]
        >`select exists(select 1 from pg_stat_activity where ${pid}::int=any(pg_blocking_pids(pid))) waiting`,
      );
      if (waiting) return true;
    }
    return false;
  };
  expect(
    await Promise.race([
      blocked(),
      pending
        .finally(() => {
          settled = true;
        })
        .then(() => false),
    ]),
  ).toBe(true);
  return { pending };
}

test("[control:b20-lock-order] revoke serializes with intake, consume and claim and duplicate writes converge", async () => {
  for (const action of [
    "intake",
    "consume",
    "delivery",
    "duplicate code",
    "duplicate replay",
  ]) {
    await fixture(async (f) => {
      const { adapter, binding } = await telegram(f);
      const code = hash();
      if (action === "consume" || action === "duplicate code") {
        expect(
          await f.tenant(
            async (tx) =>
              first(
                await tx`select outcome from private.create_adapter_link_code_in_tx(${adapter},${code},300)`,
              ).outcome,
          ),
        ).toBe("ok");
      }
      const consume = async (tx: postgres.TransactionSql, event: string) =>
        first(
          await tx`select outcome from private.consume_adapter_link_code(${adapter},${code},123,123,${event})`,
        ).outcome;
      async function replay(tx: postgres.TransactionSql) {
        await tx`select set_config('nech.auth_mode','adapter',true)`;
        return first(
          await tx`select private.claim_adapter_replay_in_tx(${adapter},${binding},'one') outcome`,
        ).outcome;
      }
      if (action === "duplicate code") {
        const { pending } = await f.runtime.begin(async (tx) => {
          expect(await consume(tx, "one")).toBe("ok");
          return overlap(f, tx, () =>
            f.runtime.begin((other) => consume(other, "two")),
          );
        });
        expect(await pending).toBe("invalid");
      } else if (action === "duplicate replay") {
        const { pending } = await f.tenant(async (tx) => {
          expect(await replay(tx)).toBe("claimed");
          return overlap(f, tx, () => f.tenant(replay));
        });
        expect(await pending).toBe("duplicate");
      } else {
        const notice =
          action === "delivery" ? await delivery(f, adapter, binding) : null;
        const { pending } = await f.tenant(async (tx) => {
          expect(
            first(
              await tx`select private.revoke_adapter_binding_in_tx(${binding}) outcome`,
            ).outcome,
          ).toBe("ok");
          return overlap(f, tx, async () => {
            if (notice)
              return f.worker(notice.post.outbox, (other) =>
                claimDelivery(other, notice.id),
              );
            if (action === "consume")
              return f.runtime.begin((other) => consume(other, "one"));
            const rejected = new Error("replay refused");
            try {
              await f.tenant(async (other) => {
                await other`select set_config('nech.auth_mode','adapter',true)`;
                expect(await append(other, f)).toBe("ok");
                if ((await replay(other)) === "forbidden") throw rejected;
              });
            } catch (error) {
              if (error === rejected) return "rolled back";
              throw error;
            }
            throw new Error("intake committed after revoke");
          });
        });
        if (notice)
          expect(await pending).toEqual({
            outcome: "dead_lettered",
            dead_letter_reason: "TARGET_REVOKED",
            message_text: null,
          });
        else if (action === "consume") expect(await pending).toBe("ok");
        else {
          expect(await pending).toBe("rolled back");
          expect(
            await f.admin`select id from public.messages where workspace_id=${f.ws}`,
          ).toHaveLength(0);
        }
      }
      const events =
        await f.admin`select event_id from private.adapter_replays where adapter_id=${adapter}`;
      expect(events.map((row) => row.event_id)).toEqual(
        action === "delivery" || action === "intake" ? [] : ["one"],
      );
    });
  }
});
