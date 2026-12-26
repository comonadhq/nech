import { expect, test } from "bun:test";
import { fixture } from "./b17-schema-counts.test";
import { furnish } from "./random-ways/place";
import { THE_RULE } from "./random-ways/law";
import { walk, type Breach } from "./random-ways/walk";

const LANES = 8;
const WALKS = Number(process.env.NECH_RANDOM_WALKS ?? 400);
const STEPS = 14;
const LIMIT_MS = 60_000 + WALKS * 400;
const FIRST_SEED = Number(process.env.NECH_RANDOM_SEED ?? 1);

class Undo extends Error {}

test(
  `[control:pending-message-law] [control:message-file-law] ${THE_RULE}, and no deletion closes a file that something uses`,
  async () => {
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
            seed < FIRST_SEED + WALKS;
            seed += LANES
          )
            await f.admin
              .begin(async (tx) => {
                const result = await walk(tx, place, seed, STEPS);
                written += result.written;
                onlyFiles += result.onlyFiles;
                closedFiles += result.closedFiles;
                keptBy.push(...result.keptBy);
                reports.whileAQuestionHolds +=
                  result.reports.whileAQuestionHolds;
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
