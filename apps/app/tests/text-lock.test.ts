import { describe, expect, test } from "bun:test";
import { createTextLock } from "../src/lib/text-lock";

const [KEY, OTHER_KEY] = [7, 8].map((sign) =>
  Buffer.alloc(32, sign).toString("base64url"),
);
const TEXT = "The offer for the fair: 1.200 €, Größe 7, 茶 ☕";

async function lockOf(key = KEY ?? "", personId = "alice") {
  const lock = await createTextLock(key, personId);
  if (lock === null) throw new Error("No lock");
  return lock;
}

describe("[control:text-lock] a locked text", () => {
  test("opens for the same person with the same key, with each sign", async () => {
    const locked = await (await lockOf()).lock(TEXT);
    expect(await (await lockOf()).open(locked)).toBe(TEXT);
    expect(locked).not.toContain("offer");
  });

  test("has a different form each time", async () => {
    const lock = await lockOf();
    expect(await lock.lock(TEXT)).not.toBe(await lock.lock(TEXT));
  });

  test.each([
    ["a different person", KEY, "bob"],
    ["a different key", OTHER_KEY, "alice"],
  ])("stays closed for %s", async (_name, key, personId) => {
    const locked = await (await lockOf()).lock(TEXT);
    expect(await (await lockOf(key, personId)).open(locked)).toBeNull();
  });

  test.each(["", "v1", "v1.a.b", "v2.AAAA.AAAA", "no text of this app"])(
    "a damaged text %p gives nothing and throws nothing",
    async (damaged) => {
      expect(await (await lockOf()).open(damaged)).toBeNull();
    },
  );
});
