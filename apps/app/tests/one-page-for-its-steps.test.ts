import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  followRouterPage,
  forgetRouterTree,
  ROUTER_TREE_OF_A_STEP,
} from "../src/lib/one-page-for-its-steps";

const [OFFICE, VAULT, HOME] = [
  "/w/north/channels/office",
  "/w/north/channels/vault",
  "/w/north",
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

  test("[control:router-tree-same-chat] a step inside one chat drops the copy, and a step to a different page keeps it", () => {
    const page = followRouterPage(OFFICE);
    expect(page.isSameChat(OFFICE)).toBe(true);
    expect(page.isSameChat(VAULT)).toBe(false);
    page.goTo(VAULT);
    page.write(VAULT);
    expect(page.isSameChat(VAULT)).toBe(true);
    expect(page.isSameChat(OFFICE)).toBe(false);
    page.goTo(HOME);
    expect(page.isSameChat(HOME)).toBe(false);
    page.goTo("/w/north/dm/abcdef12-3456-4789-abcd-123456789012");
    expect(
      page.isSameChat("/w/north/dm/abcdef12-3456-4789-abcd-123456789012"),
    ).toBe(true);
  });

  test("[control:router-tree-next-chat] while a different chat loads, a step back to the present chat keeps the copy", () => {
    const page = followRouterPage(OFFICE);
    page.goTo(VAULT);
    expect(page.isSameChat(OFFICE)).toBe(false);
    page.goTo(OFFICE);
    expect(page.isSameChat(OFFICE)).toBe(true);
  });

  test("[control:router-tree-unknown] an own step or a redirect while a chat loads makes the page unknown until the next one", () => {
    for (const written of [OFFICE, HOME]) {
      const page = followRouterPage(OFFICE);
      page.goTo(VAULT);
      page.write(written);
      for (const path of [OFFICE, VAULT, HOME])
        expect([written, path, page.isSameChat(path)]).toEqual([
          written,
          path,
          false,
        ]);
      page.goTo(OFFICE);
      expect(page.isSameChat(OFFICE)).toBe(true);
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
