import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  followRouterPage,
  forgetRouterTree,
  ROUTER_TREE_OF_A_STEP,
} from "../src/lib/one-page-for-its-steps";

const [OFFICE, VAULT, HOME, DIRECT] = [
  "/w/north/channels/office",
  "/w/north/channels/vault",
  "/w/north",
  "/w/north/dm/abcdef12-3456-4789-abcd-123456789012",
] as const;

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

  test("[control:router-tree-same-chat] a step inside one chat, Home or Knowledge drops the copy, and a step to a different page keeps it", () => {
    const page = followRouterPage(OFFICE);
    expect(page.isSamePage(OFFICE)).toBe(true);
    expect(page.isSamePage(VAULT)).toBe(false);
    page.load(VAULT);
    page.write(VAULT);
    expect(page.isSamePage(VAULT)).toBe(true);
    expect(page.isSamePage(OFFICE)).toBe(false);
    page.step(OFFICE);
    page.write(OFFICE);
    expect(page.isSamePage(OFFICE)).toBe(true);
    for (const [path, isOnePage] of [
      [HOME, true],
      [`${HOME}/knowledge`, true],
      [DIRECT, true],
      [`${HOME}/artefacts`, false],
      [`${HOME}/knowledge/more`, false],
      ["/login", false],
    ] as const) {
      page.step(path);
      expect([path, page.isSamePage(path)]).toEqual([path, isOnePage]);
    }
  });

  test("[control:router-tree-next-chat] while a different chat loads, each step back keeps its copy", () => {
    const page = followRouterPage(OFFICE);
    page.load(VAULT);
    for (const path of [OFFICE, VAULT])
      expect([path, page.isSamePage(path)]).toEqual([path, false]);
    page.step(OFFICE);
    expect(page.isSamePage(OFFICE)).toBe(true);
  });

  test("[control:router-tree-unknown] after an own step or a redirect in the meantime, the app knows the page with the next write", () => {
    for (const written of [OFFICE, DIRECT]) {
      const page = followRouterPage(OFFICE);
      page.load(VAULT);
      page.write(written);
      for (const path of [OFFICE, VAULT, DIRECT])
        expect([written, path, page.isSamePage(path)]).toEqual([
          written,
          path,
          false,
        ]);
      page.write(written);
      expect(page.isSamePage(written)).toBe(true);
      expect(page.isSamePage(VAULT)).toBe(false);
    }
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
