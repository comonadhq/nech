import { describe, expect, test } from "bun:test";
import {
  createMemoryCleaning,
  createMemoryShares,
  memoryOfPicture,
  memoryOfUpload,
} from "../src/memory-shares";

const MILLION = 1_000_000;

describe("[control:memory-shares] The memory for uploads and pictures together", () => {
  test("three large uploads and an AI picture fit, and a photo of 48 million points then waits", () => {
    const uploads = 3 * memoryOfUpload(26_214_400);
    const drawing = memoryOfPicture({
      bytes: 3 * MILLION,
      points: 1.6 * MILLION,
      mimeType: "image/png",
    });
    const photo = memoryOfPicture({
      bytes: 12 * MILLION,
      points: 48 * MILLION,
      mimeType: "image/jpeg",
    });
    expect(uploads + drawing).toBeLessThanOrEqual(500 * MILLION);
    expect(uploads + photo).toBeGreaterThan(500 * MILLION);
    expect(photo).toBeLessThanOrEqual(500 * MILLION);
  });

  test("two hundred pieces of work never hold more than the limit, and each one gets its turn", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    let held = 0;
    let most = 0;
    let done = 0;
    await Promise.all(
      Array.from({ length: 200 }, async (_, index) => {
        const bytes = 10 + ((index * 37) % 91);
        const release = await shares.take(bytes);
        if (release === null) return;
        held += bytes;
        most = Math.max(most, held);
        await Bun.sleep(index % 3);
        held -= bytes;
        release();
        done += 1;
      }),
    );
    expect(most).toBeLessThanOrEqual(100);
    expect(most).toBeGreaterThan(90);
    expect(done).toBe(200);
  });

  test("work starts in the order that it came, so small work does not keep a large one out", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    const order: string[] = [];
    const first = await shares.take(60);
    const large = shares.take(80).then((release) => {
      order.push("large");
      return release;
    });
    const small = shares.take(10).then((release) => {
      order.push("small");
      return release;
    });
    await Bun.sleep(5);
    expect(order).toEqual([]);
    first?.();
    await Promise.all([large, small]);
    expect(order).toEqual(["large", "small"]);
  });

  test("large work that finds no room lets the others pass after a time, and then gives up", async () => {
    const shares = createMemoryShares({
      limitBytes: 100,
      holdsOthersBackMs: 40,
      longestWaitMs: 90,
    });
    const slow = await shares.take(60);
    const started = performance.now();
    const large = shares.take(80);
    const small = await shares.take(10);
    expect(performance.now() - started).toBeGreaterThanOrEqual(39);
    expect(small).not.toBeNull();
    expect(await large).toBeNull();
    expect(performance.now() - started).toBeGreaterThanOrEqual(89);
    slow?.();
    small?.();
    expect(await shares.take(100)).not.toBeNull();
  });

  test("a caller who breaks off frees the way at once, and a second release changes nothing", async () => {
    let releases = 0;
    const shares = createMemoryShares({
      limitBytes: 100,
      onRelease: () => {
        releases += 1;
      },
    });
    const first = await shares.take(60);
    const breakOff = new AbortController();
    const large = shares.take(80, breakOff.signal);
    const small = shares.take(30);
    breakOff.abort();
    expect(await large).toBeNull();
    (await small)?.();
    first?.();
    first?.();
    expect(releases).toBe(2);
    expect(await shares.take(10, breakOff.signal)).toBeNull();
    const all = await shares.take(1_000);
    expect(all).not.toBeNull();
    const next = shares.take(1);
    all?.();
    expect(await next).not.toBeNull();
  });
});

test("the cleaning runs only above the limit, and at most one time in each pause", async () => {
  let usedBytes = 100;
  const cleanedAt: number[] = [];
  const cleanSoon = createMemoryCleaning({
    usedBytes: () => usedBytes,
    clean: () => {
      cleanedAt.push(performance.now());
    },
    limitBytes: 100,
    pauseMs: 60,
  });
  cleanSoon();
  await Bun.sleep(20);
  expect(cleanedAt).toHaveLength(0);

  usedBytes = 101;
  for (let call = 0; call < 5; call += 1) cleanSoon();
  await Bun.sleep(20);
  expect(cleanedAt).toHaveLength(1);
  for (let call = 0; call < 5; call += 1) cleanSoon();
  await Bun.sleep(120);
  expect(cleanedAt).toHaveLength(2);
  const [first = 0, second = 0] = cleanedAt;
  expect(second - first).toBeGreaterThanOrEqual(59);
});
