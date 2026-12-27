import { expect, test } from "bun:test";
import { fixture } from "./b17-schema-counts.test";
import { furnish } from "./random-ways/place";
import { GUEST_STEPS, STEPS } from "./random-ways/steps";
import { walk } from "./random-ways/walk";
import { breakRule, WRONG_VERSIONS } from "./random-ways/wrong-versions";

const MOST_WALKS = 100;
const LENGTH = 14;
const SEARCH_MS = 60_000;
const LIMIT_MS = 90_000;

class Undo extends Error {}

test.each(WRONG_VERSIONS)(
  "[control:pending-message-law-finds] the law finds a wrong version by itself: $name",
  (version) =>
    fixture(async (f) => {
      const place = await furnish(f);
      const first = Number(process.env.NECH_RANDOM_SEED ?? version.foundFrom);
      const end = performance.now() + SEARCH_MS;
      let found: { seed: number; law: readonly string[] } | null = null;
      let seed = first;
      for (
        ;
        found === null && seed < first + MOST_WALKS && performance.now() < end;
        seed += 1
      )
        await f.admin
          .begin(async (tx) => {
            await breakRule(tx, version);
            const { breach } = await walk(
              tx,
              place,
              seed,
              LENGTH,
              "ways" in version ? GUEST_STEPS : STEPS,
            );
            if (breach !== null) found = { seed, law: breach.law };
            throw new Undo();
          })
          .catch((error: unknown) => {
            if (!(error instanceof Undo)) throw error;
          });
      if (process.env.NECH_RANDOM_COUNT !== undefined)
        console.log(version.name, found);
      expect(
        found === null
          ? `none of the walks ${first} to ${seed - 1} finds it`
          : "found",
      ).toBe("found");
    }),
  LIMIT_MS,
);
