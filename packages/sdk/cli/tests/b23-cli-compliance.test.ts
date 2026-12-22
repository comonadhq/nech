import { expect, test } from "bun:test";
import { setup } from "./cli.test";

test("[control:b23-cli-compliance] compliance commands serialize inputs and mask credentials in output", async () => {
  const f = setup();
  const id = "11111111-1111-4111-8111-111111111111";
  const cases: readonly (readonly [string, string, string, string])[] = [
    ["audit list --limit 2", "GET", "/v1/audit?limit=2", ""],
    [`audit get ${id}`, "GET", "/v1/audit/" + id, ""],
    ["retention get", "GET", "/v1/retention", ""],
    [
      "retention update --audit-retention-days 365",
      "PATCH",
      "/v1/retention",
      '{"auditRetentionDays":365}',
    ],
    [
      `messages redact ${id} --reason confidential`,
      "POST",
      "/v1/messages/" + id + "/redact",
      '{"reason":"confidential"}',
    ],
    [
      "exports create --idempotency-key archive",
      "POST",
      "/v1/exports",
      '{"idempotencyKey":"archive"}',
    ],
    ["exports list --limit 3", "GET", "/v1/exports?limit=3", ""],
    [`exports get ${id}`, "GET", "/v1/exports/" + id, ""],
    ["workspace delete", "POST", "/v1/workspace/deletion", "{}"],
    ["workspace undelete", "DELETE", "/v1/workspace/deletion", ""],
    [
      "workspace rename --slug alex --name Alex",
      "PATCH",
      "/v1/workspace",
      '{"slug":"alex","name":"Alex"}',
    ],
  ];
  for (const [command, method, path, body] of cases) {
    const result = await f.run(
      command.split(" "),
      () => Response.json({ value: "nech_pat_privateValue" }),
      { env: { NECH_TOKEN: "nech_pat_privateValue" } },
    );
    expect(result.exit).toBe(0);
    expect(result.stdout).not.toContain("nech_pat_privateValue");
    const call = f.calls.at(-1);
    expect([
      call?.method,
      call?.url.pathname + String(call?.url.search),
      call?.body,
    ]).toEqual([method, path, body]);
  }
  const missingFlags = await f.run(["workspace", "rename"]);
  expect(missingFlags.exit).toBe(2);
  expect(missingFlags.stderr).toContain("--slug or --name");
});
