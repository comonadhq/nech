import { expect, test } from "bun:test";
import { RUNTIME_URL } from "../../../packages/db/tests/test-env";
import { createApiServerFromEnv } from "../src/main";

test("[control:known-types-report] the API logs how many texts were known, new and forgotten, with no text and no value", async () => {
  const token = "nech_wh_" + "k".repeat(43);
  const originalLog = console.log;
  for (const [word, enabled] of [
    [undefined, true],
    ["off", false],
  ] as const) {
    const lines: string[] = [];
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      const handle = createApiServerFromEnv({
        NODE_ENV: "test",
        DATABASE_URL: RUNTIME_URL,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
        NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
        NECH_KNOWN_PARAMETER_TYPES: word,
      });
      try {
        for (let call = 0; call < 3; call += 1)
          expect(
            (
              await handle.app.request("/v1/workspace-shell", {
                headers: {
                  authorization: `Bearer ${token}`,
                  "x-nech-workspace-id": crypto.randomUUID(),
                },
              })
            ).status,
          ).toBe(401);
      } finally {
        await handle.close();
      }
    } finally {
      console.log = originalLog;
    }
    const reports = lines.filter((line) =>
      line.includes("Parameter types of database statements"),
    );
    expect(reports).toHaveLength(2);
    expect(JSON.parse(reports[0] ?? "").fields).toEqual({
      enabled,
      known: 0,
      new: 0,
      forgotten: 0,
    });
    expect(JSON.parse(reports[1] ?? "").fields).toEqual({
      enabled,
      known: enabled ? 2 : 0,
      new: enabled ? 1 : 0,
      forgotten: 0,
    });
    expect(reports.join()).not.toContain(token);
    expect(reports.join().toLowerCase()).not.toContain("select");
  }
});

test("[control:known-types-switch-refused] the API does not start with an unknown word in the switch", () => {
  expect(() =>
    createApiServerFromEnv({
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_KNOWN_PARAMETER_TYPES: "false",
    }),
  ).toThrow("NECH_KNOWN_PARAMETER_TYPES must be on or off");
});
