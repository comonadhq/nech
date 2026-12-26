import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  forgetRouterTree,
  ROUTER_TREE_OF_A_STEP,
} from "../src/components/use-one-page-for-its-steps";

describe("the steps of one page", () => {
  test("[control:router-tree-forgotten] a step loses only the copy of the page tree, and a step without it stays as it is", () => {
    const step: Record<string, unknown> = {
      __NA: true,
      [ROUTER_TREE_OF_A_STEP]: { tree: [] },
    };
    forgetRouterTree(step);
    expect(step).toEqual({ __NA: true });
    for (const other of [null, undefined, "a text", {}, { own: 1 }]) {
      const before = structuredClone(other);
      forgetRouterTree(other);
      expect(other).toEqual(before);
    }
    const closed = Object.freeze({ [ROUTER_TREE_OF_A_STEP]: 1 });
    expect(() => forgetRouterTree(closed)).not.toThrow();
  });

  test("[control:router-tree-name] the installed Next.js still uses this private name. If not, read ADR 0043 D10 before the upgrade", () => {
    const router = readFileSync(
      Bun.resolveSync(
        "next/dist/client/components/app-router.js",
        import.meta.dir,
      ),
      "utf8",
    );
    expect(router).toContain(`state.${ROUTER_TREE_OF_A_STEP}`);
  });
});
