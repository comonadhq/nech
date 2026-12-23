import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitlistAction } from "../src/components/marketing/waitlist-action";
import {
  WaitlistConfirmView,
  type ConfirmState,
  type GuideLink,
} from "../src/components/marketing/waitlist-confirm";
import { AGENT_GUIDE_CATALOG } from "../src/lib/agent-guides";

const GUIDES: readonly GuideLink[] = AGENT_GUIDE_CATALOG.map(
  ({ slug, displayName, href }) => ({ slug, name: displayName, href }),
);

function confirmHtml(state: ConfirmState, isOpen = true): string {
  return renderToStaticMarkup(
    createElement(WaitlistConfirmView, {
      state,
      isOpen,
      guides: GUIDES,
      onConfirm: () => {
        throw new Error("a render must not confirm");
      },
    }),
  );
}

function headingOf(html: string): string | undefined {
  return /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];
}

function buttonsOf(html: string): readonly string[] {
  return [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].flatMap(
    ([, label]) => (label === undefined ? [] : [label]),
  );
}

function linksOf(html: string): readonly string[] {
  return [...html.matchAll(/<a href="([^"]*)"/g)].flatMap(([, href]) =>
    href === undefined ? [] : [href],
  );
}

test.each([
  [{ status: "ready" }, "Confirm my address", null],
  [{ status: "sending" }, "Confirming", null],
  [
    { status: "rate_limited" },
    "Confirm my address",
    "Too many tries came from your network. Try again in an hour.",
  ],
  [
    { status: "not_open" },
    "Confirm my address",
    "The waiting list is not open now. We did not change anything.",
  ],
  [
    { status: "unavailable" },
    "Confirm my address",
    "We could not finish this step. Press the button again.",
  ],
] satisfies readonly (readonly [ConfirmState, string, string | null])[])(
  "a link in state %j asks for one press and explains a failure",
  (state, action, failure) => {
    const html = confirmHtml(state);
    expect(headingOf(html)).toBe("Confirm your address.");
    expect(buttonsOf(html)).toEqual([action]);
    expect(/text-danger">([^<]*)</.exec(html)?.[1] ?? null).toBe(failure);
  },
);

test("[control:waitlist-confirm-page] a confirmed address gets the guides of its own agents and the full list", () => {
  const html = confirmHtml({
    status: "confirmed",
    agents: ["codex", "claude-code"],
  });
  expect(headingOf(html)).toBe("You are on the list.");
  expect(linksOf(html).toSorted()).toEqual([
    "/docs/agents",
    "/docs/agents/claude-code",
    "/docs/agents/codex",
  ]);
  expect(linksOf(confirmHtml({ status: "confirmed", agents: [] }))).toEqual([
    "/docs/agents",
  ]);
});

test.each([{ status: "link_expired" }, { status: "invalid_request" }] as const)(
  "a dead link in state %j has no confirm button and leads back to the form",
  (state) => {
    const html = confirmHtml(state);
    expect(headingOf(html)).toBe("This link does not work any more.");
    expect(html).not.toContain("<button");
    expect(linksOf(html)).toEqual(["/#join"]);
    expect(html).toContain(
      "One address gets one email in 24 hours. Open the full link from that email, or join again after 24 hours.",
    );
  },
);

test("[control:waitlist-dead-link-closed] a dead link offers the form only while the list is open", () => {
  const deadLink = (isOpen: boolean) =>
    confirmHtml({ status: "link_expired" }, isOpen);
  expect(linksOf(deadLink(true))).toEqual(["/#join"]);
  expect(linksOf(deadLink(false))).toEqual([]);
  expect(deadLink(false)).toContain("The waiting list is not open now.");
  expect(deadLink(false)).not.toContain("join again");
});

test("[control:waitlist-flag] the page offers the form only when the build flag opens the list", () => {
  const html = renderToStaticMarkup(
    createElement(WaitlistAction, { tone: "light" }),
  );
  expect(html).toContain("The waiting list opens soon.");
  expect(html).not.toContain("<form");
  expect(linksOf(html)).toEqual(["/docs", "https://github.com/comonadhq/nech"]);
});
