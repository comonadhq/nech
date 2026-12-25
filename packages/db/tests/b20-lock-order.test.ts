import { expect, test } from "bun:test";
import type postgres from "postgres";
import {
  emailFixture,
  first,
  fixture,
  hash,
  type Fixture,
} from "./b17-schema-counts.test";
import { telegram, delivery, claimDelivery } from "./b20-adapters-sql.test";
import { append } from "./b20-auth-mode-sql.test";
import { saveSecret, saveTelegramBot } from "./support/adapter-secrets";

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
        const bot = { account: "111", username: "notify_bot" };
        expect(
          (await f.tenant((tx) => saveTelegramBot(tx, adapter, bot))).outcome,
        ).toBe("ok");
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

interface Step {
  readonly open: (
    run: (tx: postgres.TransactionSql) => Promise<string>,
  ) => Promise<string>;
  readonly run: (tx: postgres.TransactionSql) => Promise<string>;
}

async function mail(f: Fixture, withKey = true) {
  const adapter = await f.tenant(async (tx) => {
    const { adapter_id } = first(
      await tx<
        { adapter_id: string }[]
      >`select adapter_id from private.set_adapter_in_tx(null,'email',0,'{"displayName":"Mail","emailFrom":"team@example.org","emailReplyDomain":"example.org"}')`,
    );
    return adapter_id;
  });
  const link: Step = {
    open: f.tenant,
    run: async (tx) =>
      first(
        await tx<
          { outcome: string }[]
        >`select outcome from private.bind_adapter_email_in_tx(${adapter},'ada@example.org')`,
      ).outcome,
  };
  const set = (settings: object): Step => ({
    open: f.tenant,
    run: async (tx) =>
      first(
        await tx<
          { outcome: string }[]
        >`select outcome from private.set_adapter_in_tx(${adapter},'email',1,${JSON.stringify(settings)}::text::jsonb)`,
      ).outcome,
  });
  const newKey: Step = {
    open: f.tenant,
    run: async (tx) =>
      String((await saveSecret(tx, adapter, "resend_api_key")).outcome),
  };
  if (withKey) expect(await newKey.open(newKey.run)).toBe("ok");
  return { adapter, link, set, newKey };
}
async function bot(f: Fixture, linked: boolean) {
  const { adapter, binding } = await telegram(f);
  const token = (account: string): Step => ({
    open: f.tenant,
    run: async (tx) =>
      String(
        (
          await saveTelegramBot(tx, adapter, {
            account,
            username: "notify_bot",
          })
        ).outcome,
      ),
  });
  const off: Step = {
    open: f.tenant,
    run: async (tx) =>
      first(
        await tx<
          { outcome: string }[]
        >`select outcome from private.set_adapter_in_tx(${adapter},'telegram',1,'{"status":"disabled"}')`,
      ).outcome,
  };
  expect(await token("111").open(token("111").run)).toBe("ok");
  if (!linked)
    await f.admin`update public.adapter_bindings set status='revoked',revoked_at=now() where id=${binding}`;
  return { adapter, binding, token, off };
}
async function claimStep(
  f: Fixture,
  adapter: string,
  binding: string,
): Promise<Step> {
  const notice = await delivery(f, adapter, binding);
  return {
    open: (run) => f.worker(notice.post.outbox, run),
    run: async (tx) => String((await claimDelivery(tx, notice.id)).outcome),
  };
}
async function linkOf(f: Fixture, adapter: string) {
  return first(
    await f.admin<
      { id: string }[]
    >`select id from public.adapter_bindings where adapter_id=${adapter} and status='active'`,
  ).id;
}
const OFF_AND_MOVED = {
  status: "disabled",
  emailReplyDomain: "example.net",
};
const RACES: readonly {
  readonly name: string;
  readonly steps: (f: Fixture) => Promise<{
    readonly adapter: string;
    readonly change: Step;
    readonly other: Step;
  }>;
  readonly otherFirst: readonly [string, string, number];
  readonly changeFirst: readonly [string, string, number];
}[] = [
  {
    name: "a new reply domain and an email link",
    steps: async (f) => {
      const { adapter, link, set } = await mail(f);
      return {
        adapter,
        change: set({ emailReplyDomain: "example.net" }),
        other: link,
      };
    },
    otherFirst: ["ok", "conflict", 1],
    changeFirst: ["ok", "ok", 1],
  },
  {
    name: "a new mail key and an email link",
    steps: async (f) => {
      const { adapter, link, newKey } = await mail(f);
      return { adapter, change: newKey, other: link };
    },
    otherFirst: ["ok", "conflict", 1],
    changeFirst: ["ok", "ok", 1],
  },
  {
    name: "the first mail key and an email link",
    steps: async (f) => {
      const { adapter, link, newKey } = await mail(f, false);
      return { adapter, change: newKey, other: link };
    },
    otherFirst: ["not_found", "ok", 0],
    changeFirst: ["ok", "ok", 1],
  },
  {
    name: "a different bot and a Telegram link",
    steps: async (f) => {
      const { adapter, token } = await bot(f, false);
      const code = hash();
      await f.tenant(async (tx) => {
        await tx`select outcome from private.create_adapter_link_code_in_tx(${adapter},${code},300)`;
      });
      return {
        adapter,
        change: token("222"),
        other: {
          open: async (run) => String(await f.runtime.begin(run)),
          run: async (tx) =>
            first(
              await tx<
                { outcome: string }[]
              >`select outcome from private.consume_adapter_link_code(${adapter},${code},123,123,'one')`,
            ).outcome,
        },
      };
    },
    otherFirst: ["ok", "conflict", 1],
    changeFirst: ["ok", "invalid", 0],
  },
  {
    name: "a new token of the same bot and a claim",
    steps: async (f) => {
      const { adapter, binding, token } = await bot(f, true);
      return {
        adapter,
        change: token("111"),
        other: await claimStep(f, adapter, binding),
      };
    },
    otherFirst: ["claimed", "ok", 1],
    changeFirst: ["ok", "claimed", 1],
  },
  {
    name: "a turn-off with a new reply domain and a claim",
    steps: async (f) => {
      const { adapter, link, set } = await mail(f);
      expect(await link.open(link.run)).toBe("ok");
      return {
        adapter,
        change: set(OFF_AND_MOVED),
        other: await claimStep(f, adapter, await linkOf(f, adapter)),
      };
    },
    otherFirst: ["claimed", "ok", 0],
    changeFirst: ["ok", "dead_lettered", 0],
  },
  {
    name: "a turn-off with a new reply domain and an intake",
    steps: async (f) => {
      const { adapter, link, set } = await mail(f);
      expect(await link.open(link.run)).toBe("ok");
      const binding = await linkOf(f, adapter);
      return {
        adapter,
        change: set(OFF_AND_MOVED),
        other: {
          open: f.tenant,
          run: async (tx) => {
            await tx`select set_config('nech.auth_mode','adapter',true)`;
            return first(
              await tx<
                { outcome: string }[]
              >`select private.claim_adapter_replay_in_tx(${adapter},${binding},'one') outcome`,
            ).outcome;
          },
        },
      };
    },
    otherFirst: ["claimed", "ok", 0],
    changeFirst: ["ok", "forbidden", 0],
  },
  {
    name: "a turn-off with a new reply domain and an email link",
    steps: async (f) => {
      const { adapter, link, set } = await mail(f);
      return { adapter, change: set(OFF_AND_MOVED), other: link };
    },
    otherFirst: ["ok", "ok", 0],
    changeFirst: ["ok", "not_found", 0],
  },
  {
    name: "a new mail key and a reseal",
    steps: async (f) => {
      const { adapter, newKey } = await mail(f);
      const { id: key } = first(
        await f.admin<
          { id: string }[]
        >`select id from private.adapter_credentials where adapter_id=${adapter}`,
      );
      return {
        adapter,
        change: newKey,
        other: {
          open: f.tenant,
          run: async (tx) =>
            first(
              await tx<
                { outcome: string }[]
              >`select outcome from private.reseal_adapter_credential_in_tx(${key},'test','next',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)})`,
            ).outcome,
        },
      };
    },
    otherFirst: ["ok", "ok", 0],
    changeFirst: ["ok", "secret_unavailable", 0],
  },
  {
    name: "a new token of the same bot and a turn-off",
    steps: async (f) => {
      const { adapter, token, off } = await bot(f, true);
      return { adapter, change: token("111"), other: off };
    },
    otherFirst: ["ok", "ok", 1],
    changeFirst: ["ok", "ok", 1],
  },
];

test.each(RACES)(
  "[control:adapter-account-order] $name run one after the other",
  async ({ steps, otherFirst, changeFirst }) => {
    for (const [changeLeads, expected] of [
      [false, otherFirst],
      [true, changeFirst],
    ] as const)
      await emailFixture(async (f) => {
        const { adapter, change, other } = await steps(f);
        const [leader, follower] = changeLeads
          ? [change, other]
          : [other, change];
        let waiting: Promise<string> | undefined;
        const led = await leader.open(async (tx) => {
          const outcome = await leader.run(tx);
          waiting = (await overlap(f, tx, () => follower.open(follower.run)))
            .pending;
          return outcome;
        });
        const followed = await waiting;
        const links = first(
          await f.admin<
            { live: number }[]
          >`select count(*)::int live from public.adapter_bindings where adapter_id=${adapter} and status='active'`,
        ).live;
        expect([led, String(followed), links]).toEqual([...expected]);
      });
  },
);

test("[control:adapter-account-two-saves] two saves at the same moment both end, and the last one is present", () =>
  emailFixture(async (f) => {
    const { adapter, newKey } = await mail(f);
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => newKey.open(newKey.run)),
    );
    expect(outcomes).toEqual(Array(6).fill("ok"));
    const versions =
      await f.admin`select version from private.adapter_credentials where adapter_id=${adapter} and revoked_at is null`;
    expect(versions.map(({ version }) => version)).toEqual([7]);
  }));
