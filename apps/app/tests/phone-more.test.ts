import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import { findPageStep, type HistoryStep } from "../src/lib/step-of-chats";

test("[control:phone-no-drawer] the app has no navigation drawer or trigger", () => {
  const root = join(import.meta.dir, "../src");
  const removed =
    /mobile-nav-(drawer|trigger)|MobileNavDrawer|drawer_set|drawer_exited/u;
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (file) => /\.[jt]sx?$/u.test(file),
  );
  expect(files).toContain("components/chrome/mobile-shell-bar.tsx");
  expect(
    files.filter(
      (file) =>
        removed.test(file) ||
        removed.test(readFileSync(join(root, file), "utf8")),
    ),
  ).toEqual([]);
});

test("[control:phone-more-login] sign-in keeps More and drops unrelated parameters", () => {
  expect(sanitizeReturnUrl("/w/acme/more?message=private")).toBe(
    "/w/acme/more",
  );
});

const step = (path: string, sameDocument = true): HistoryStep => ({
  key: path,
  url: "https://app.nech.ai" + path,
  sameDocument,
});

test.each([
  ["artefacts", [step("/w/acme/memory"), step("/w/acme/more")], "/w/acme/more"],
  [
    "billing",
    [
      step("/w/acme/activity"),
      step("/w/acme/governance"),
      step("/w/acme/settings?open=rules"),
      step("/w/acme/work?kind=request"),
    ],
    "/w/acme/work?kind=request",
  ],
  [
    "connections",
    [step("/w/acme/agents?show=guests")],
    "/w/acme/agents?show=guests",
  ],
  ["communications", [step("/w/acme/chats")], "/w/acme/chats"],
  [
    "memory",
    [step("/w/acme/memory?scope=personal"), step("/w/acme")],
    "/w/acme",
  ],
  ["memory", [step("/w/acme/settings")], "/w/acme/settings"],
  ["memory", [step("/w/acme/channels/general")], "/w/acme/channels/general"],
  ["settings", [step("/w/acme/work", false)], null],
  ["memory", [step("/w/acme2/more"), step("/w/acme/work")], null],
  ["connections", [step("/onboarding"), step("/w/acme/more")], null],
  ["memory", [{ key: "missing", url: null, sameDocument: true }], null],
  ["settings", [], null],
] as const)(
  "[control:phone-page-step] Back from %s skips only steps in the same section",
  (page, below, expected) => {
    expect(findPageStep(below, "acme", "/w/acme/" + page)).toBe(expected);
  },
);
