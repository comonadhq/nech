import { describe, expect, test } from "bun:test";
import { memoryOfPicture } from "@nech/domain";
import {
  createMemoryCleaning,
  createMemoryShares,
  memoryOfUpload,
} from "../src/memory-shares";

const MILLION = 1_000_000;

describe("[control:memory-shares] The memory for uploads and pictures together", () => {
  test("an AI picture fits beside three large uploads, and each picture fits alone", () => {
    const uploads = 3 * memoryOfUpload(26_214_400);
    const drawing = memoryOfPicture({
      fileBytes: 3 * MILLION,
      points: 1.6 * MILLION,
      kind: "drawing",
    });
    const progressive = memoryOfPicture({
      fileBytes: 6 * MILLION,
      points: 48 * MILLION,
      kind: "progressive",
    });
    expect(uploads + drawing).toBeLessThanOrEqual(500 * MILLION);
    expect(progressive).toBeLessThanOrEqual(500 * MILLION);
  });

  test("two uploads that only started leave room for a photo of 48 million points", () => {
    const started = 2 * 26_214_400;
    const photo = memoryOfPicture({
      fileBytes: 12 * MILLION,
      points: 48 * MILLION,
      kind: "photo",
    });
    expect(started + photo).toBeLessThanOrEqual(500 * MILLION);
  });

  test("a share grows before new work starts, and gives back all that it holds", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    const upload = await shares.take(10);
    const picture = await shares.take(80);
    let hasStarted = false;
    const next = shares.take(20).then((share) => {
      hasStarted = true;
      return share;
    });
    const grown = upload?.growTo(50);
    await Bun.sleep(5);
    picture?.release();
    expect(await grown).toBe(true);
    await Bun.sleep(5);
    expect(hasStarted).toBe(true);
    (await next)?.release();
    const tooMuch = shares.take(51);
    upload?.release();
    expect(await tooMuch).not.toBeNull();
  });

  test("a share that ends while it grows takes nothing with it", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    const upload = await shares.take(10);
    const picture = await shares.take(80);
    const grown = upload?.growTo(50);
    upload?.release();
    expect(await grown).toBe(false);
    picture?.release();
    expect(await shares.take(100)).not.toBeNull();
  });

  test("two hundred pieces of work never hold more than the limit, and each one gets its turn", async () => {
    const shares = createMemoryShares({ limitBytes: 100 });
    let held = 0;
    let most = 0;
    let done = 0;
    await Promise.all(
      Array.from({ length: 200 }, async (_, index) => {
        const bytes = 10 + ((index * 37) % 91);
        const share = await shares.take(bytes);
        if (share === null) return;
        held += bytes;
        most = Math.max(most, held);
        await Bun.sleep(index % 3);
        held -= bytes;
        share.release();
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
    const large = shares.take(80).then((share) => {
      order.push("large");
      return share;
    });
    const small = shares.take(10).then((share) => {
      order.push("small");
      return share;
    });
    await Bun.sleep(5);
    expect(order).toEqual([]);
    first?.release();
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
    slow?.release();
    small?.release();
    expect(await shares.take(100)).not.toBeNull();
  });

  test("a caller who breaks off frees the way at once, and a second release changes nothing", async () => {
    let releases = 0;
    const shares = createMemoryShares({
      limitBytes: 100,
      afterCleaning: (giveBack) => {
        releases += 1;
        giveBack();
      },
    });
    const first = await shares.take(60);
    const breakOff = new AbortController();
    const large = shares.take(80, breakOff.signal);
    const small = shares.take(30);
    breakOff.abort();
    expect(await large).toBeNull();
    (await small)?.release();
    first?.release();
    first?.release();
    expect(releases).toBe(2);
    expect(await shares.take(10, breakOff.signal)).toBeNull();
    const all = await shares.take(1_000);
    expect(all).not.toBeNull();
    const next = shares.take(1);
    all?.release();
    expect(await next).not.toBeNull();
  });
});

test("the next work starts after the cleaning, because the memory comes back only then", async () => {
  const cleaned: (() => void)[] = [];
  const shares = createMemoryShares({
    limitBytes: 100,
    afterCleaning: (giveBack) => {
      cleaned.push(giveBack);
    },
  });
  let hasStarted = false;
  const first = await shares.take(80);
  const next = shares.take(80).then((share) => {
    hasStarted = true;
    return share;
  });
  first?.release();
  await Bun.sleep(5);
  expect(hasStarted).toBe(false);
  cleaned.shift()?.();
  expect(await next).not.toBeNull();
});

test("below the limit the memory comes back at once, and above it with the next cleaning", async () => {
  let usedBytes = 100;
  const cleanedAt: number[] = [];
  const back: number[] = [];
  const afterCleaning = createMemoryCleaning({
    usedBytes: () => usedBytes,
    clean: () => {
      cleanedAt.push(performance.now());
    },
    limitBytes: 100,
    pauseMs: 60,
  });
  const release = (number: number) =>
    afterCleaning(() => {
      back.push(number);
    });
  release(1);
  expect(back).toEqual([1]);
  expect(cleanedAt).toHaveLength(0);

  usedBytes = 101;
  release(2);
  release(3);
  expect(back).toEqual([1]);
  await Bun.sleep(20);
  expect(back).toEqual([1, 2, 3]);
  expect(cleanedAt).toHaveLength(1);

  usedBytes = 102;
  release(4);
  await Bun.sleep(20);
  expect(back).toEqual([1, 2, 3]);
  await Bun.sleep(100);
  expect(back).toEqual([1, 2, 3, 4]);
  expect(cleanedAt).toHaveLength(2);
  const [first = 0, second = 0] = cleanedAt;
  expect(second - first).toBeGreaterThanOrEqual(59);
});

test("each share above the limit waits for a cleaning, and a long cleaning makes the next pause longer", async () => {
  const cleanedAt: number[] = [];
  const back: number[] = [];
  const afterCleaning = createMemoryCleaning({
    usedBytes: () => 101,
    clean: () => {
      const started = performance.now();
      cleanedAt.push(started);
      Bun.sleepSync(20);
    },
    limitBytes: 100,
    pauseMs: 1,
  });
  afterCleaning(() => back.push(1));
  await Bun.sleep(30);
  expect(back).toEqual([1]);
  afterCleaning(() => back.push(2));
  await Bun.sleep(30);
  expect(back).toEqual([1]);
  await Bun.sleep(120);
  expect(back).toEqual([1, 2]);
  const [first = 0, second = 0] = cleanedAt;
  expect(second - first).toBeGreaterThanOrEqual(99);
});
