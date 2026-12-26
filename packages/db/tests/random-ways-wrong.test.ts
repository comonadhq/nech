import { expect, test } from "bun:test";
import { fixture } from "./b17-schema-counts.test";
import { furnish } from "./random-ways/place";
import { walk } from "./random-ways/walk";
import { breakRule, WRONG_VERSIONS } from "./random-ways/wrong-versions";

const MOST_WALKS = 600;
const STEPS = 14;
const LIMIT_MS = 300_000;

class Undo extends Error {}

test.each(WRONG_VERSIONS)(
  "[control:pending-message-law-finds] the law finds a wrong version by itself: $name",
  (version) =>
    fixture(async (f) => {
      const place = await furnish(f);
      const first = Number(process.env.NECH_RANDOM_SEED ?? version.foundFrom);
      let found: { seed: number; law: readonly string[] } | null = null;
      for (
        let seed = first;
        found === null && seed < first + MOST_WALKS;
        seed += 1
      )
        await f.admin
          .begin(async (tx) => {
            await breakRule(tx, version);
            const { breach } = await walk(tx, place, seed, STEPS);
            if (breach !== null) found = { seed, law: breach.law };
            throw new Undo();
          })
          .catch((error: unknown) => {
            if (!(error instanceof Undo)) throw error;
          });
      if (process.env.NECH_RANDOM_COUNT !== undefined)
        console.log(version.name, found);
      expect(found).not.toBeNull();
    }),
  LIMIT_MS,
);
