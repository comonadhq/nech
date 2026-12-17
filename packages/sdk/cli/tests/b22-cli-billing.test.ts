import { expect, test } from "bun:test";
import { setup } from "./cli.test";
test("[control:b22-cli-billing] billing reads preserve JSON and a quota refusal clears the pending write", async () => {
  const f = setup();
  const view = {
    mode: "paid",
    plan: "team",
    status: "expired",
    writable: false,
    quotas: [{ dimension: "monthly_messages", used: 9999, limit: 10000 }],
  };
  const get = ["billing", "get"];
  expect(
    (await f.run(get, () => Response.json(view), { human: true })).stdout,
  ).toBe(
    "Plan  team\nStatus  expired\nRead-only\nmonthly messages 9,999 / 10,000\n",
  );
  expect((await f.run(get, () => Response.json(view))).stdout).toBe(
    JSON.stringify(view) + "\n",
  );
  expect(
    (await f.run(["billing", "plans"], () => Response.json({ plans: [] })))
      .stdout,
  ).toBe('{"plans":[]}\n');
  expect(f.calls.map((c) => [c.method, c.url.pathname])).toEqual([
    ["GET", "/v1/billing"],
    ["GET", "/v1/billing"],
    ["GET", "/v1/billing/plans"],
  ]);
  const result = await f.run(
    [
      "messages",
      "send",
      "--conversation",
      "11111111-1111-4111-8111-111111111111",
      "--text-stdin",
      "--idempotency-key",
      "quota",
    ],
    () => {
      expect(f.files()).toHaveLength(1);
      return Response.json(
        { error: { code: "QUOTA_EXCEEDED", message: "Limit reached" } },
        { status: 402 },
      );
    },
  );
  expect(result.exit).toBe(5);
  expect(f.files()).toEqual([]);
});
