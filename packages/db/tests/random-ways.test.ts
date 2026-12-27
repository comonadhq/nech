import { expect, test } from "bun:test";
import { fixture } from "./b17-schema-counts.test";
import { furnish } from "./random-ways/place";
import { THE_RULE } from "./random-ways/law";
import { GUEST_STEPS, STEPS, type Step } from "./random-ways/steps";
import { walk, type Breach } from "./random-ways/walk";

const LANES = 8;
const WALKS = Number(process.env.NECH_RANDOM_WALKS ?? 400);
const LENGTH = 14;
const LIMIT_MS = 60_000 + WALKS * 400;
const FIRST_SEED = Number(process.env.NECH_RANDOM_SEED ?? 1);

const SAME_SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

class Undo extends Error {}

const walkInNewPlace = async (
  ways: readonly Step[],
  settings: readonly string[],
) => {
  const walks: string[] = [];
  await fixture(async (f) => {
    const place = await furnish(f);
    for (const seed of SAME_SEEDS)
      await f.admin
        .begin(async (tx) => {
          for (const setting of settings) await tx.unsafe(setting);
          const { steps } = await walk(tx, place, seed, LENGTH, ways);
          walks.push(
            steps.join("\n").replace(/[0-9a-f]{8}(-[0-9a-f]{4,12}){4}/g, "ID"),
          );
          throw new Undo();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Undo)) throw error;
        });
  });
  return walks;
};

const WAYS = { "each step": STEPS, "guests who go": GUEST_STEPS } as const;

test.each(Object.entries(WAYS))(
  "one seed is one walk, with new IDs and with a different plan of the database: %s",
  async (_, ways) => {
    const [usual, byIndex] = await Promise.all([
      walkInNewPlace(ways, []),
      walkInNewPlace(ways, [
        "set local enable_seqscan = off",
        "set local enable_bitmapscan = off",
      ]),
    ]);
    expect(usual).toHaveLength(SAME_SEEDS.length);
    expect(byIndex).toEqual(usual);
  },
  LIMIT_MS,
);

async function runWalks(ways: readonly Step[], count: number) {
  const breaches: Breach[] = [];
  let written = 0;
  let onlyFiles = 0;
  let closedFiles = 0;
  const keptBy: string[] = [];
  const reports = { whileAQuestionHolds: 0, stoppedForTheSide: 0 };
  await Promise.all(
    Array.from({ length: LANES }, (_, lane) =>
      fixture(async (f) => {
        const place = await furnish(f);
        for (
          let seed = FIRST_SEED + lane;
          seed < FIRST_SEED + count;
          seed += LANES
        )
          await f.admin
            .begin(async (tx) => {
              const result = await walk(tx, place, seed, LENGTH, ways);
              written += result.written;
              onlyFiles += result.onlyFiles;
              closedFiles += result.closedFiles;
              keptBy.push(...result.keptBy);
              reports.whileAQuestionHolds += result.reports.whileAQuestionHolds;
              reports.stoppedForTheSide += result.reports.stoppedForTheSide;
              if (result.breach !== null) breaches.push(result.breach);
              throw new Undo();
            })
            .catch((error: unknown) => {
              if (!(error instanceof Undo)) throw error;
            });
      }),
    ),
  );
  if (process.env.NECH_RANDOM_COUNT !== undefined)
    console.log(
      reports,
      { written, onlyFiles, closedFiles },
      Object.groupBy(keptBy, (use) => use),
    );
  expect(
    breaches.sort((a, b) => a.steps.length - b.steps.length).slice(0, 3),
  ).toEqual([]);
  return { written, onlyFiles, closedFiles, keptBy };
}

test(
  `[control:pending-message-law] [control:message-file-law] ${THE_RULE}, and no deletion closes a file that something uses`,
  async () => {
    const { written, onlyFiles, closedFiles, keptBy } = await runWalks(
      STEPS,
      WALKS,
    );
    expect(written).toBeGreaterThan(WALKS);
    expect(onlyFiles).toBeGreaterThan(WALKS / 20);
    expect(closedFiles).toBeGreaterThan(WALKS / 20);
    if (WALKS >= (FIRST_SEED === 1 ? 400 : 2_000))
      expect([...new Set(keptBy)].sort()).toEqual([
        "a fact",
        "a handoff",
        "a held text",
        "a message",
        "an answer",
        "an open approval",
      ]);
  },
  LIMIT_MS,
);

test(
  "[control:guest-leaves-law] when a guest goes, their questions end, and words that waited for a yes still wait",
  async () => {
    const count = WALKS / 2;
    const { written } = await runWalks(GUEST_STEPS, count);
    expect(written).toBeGreaterThan(count);
  },
  LIMIT_MS,
);
