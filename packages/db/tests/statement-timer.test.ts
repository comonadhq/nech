import { expect, test } from "bun:test";
import postgres from "postgres";
import { withKnownParameterTypes } from "../src/known-parameter-types";
import { ADMIN_URL } from "./test-env";

test("[control:db-timing-statement] each statement reports its start and one end, also when it fails", async () => {
  const open: number[] = [];
  let next = 0;
  const raw = postgres(ADMIN_URL, {
    max: 2,
    max_pipeline: 1,
    prepare: false,
    onnotice: () => {},
  });
  const client = withKnownParameterTypes(raw, {
    onStatement: () => {
      const statement = (next += 1);
      open.push(statement);
      return () => {
        expect(open).toContain(statement);
        open.splice(open.indexOf(statement), 1);
      };
    },
  });
  const run = async (text: string, values?: number[]) => {
    const running = client.unsafe(text, values);
    expect(open).toEqual([next]);
    const failed = await running.then(
      () => false,
      () => true,
    );
    expect(open).toEqual([]);
    return failed;
  };
  try {
    expect(await run("select 1")).toBe(false);
    expect(await run("select $1::int4", [1])).toBe(false);
    expect(await run("select $1::int4", [2])).toBe(false);
    expect(await run("select no_column")).toBe(true);
    expect(await run("select 1 / $1::int4", [0])).toBe(true);
    expect(await run("select 1 / $1::int4", [1])).toBe(false);
    expect(await run("select 1 / $1::int4", [0])).toBe(true);
    expect(next).toBe(7);
  } finally {
    await raw.end();
  }
});
