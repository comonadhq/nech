import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WAYS_IN, WaysIn } from "../src/components/marketing/ways-in";

const REPO_ROOT = resolve(import.meta.dir, "../../..");

const DOORS_IN_CODE: Readonly<Record<string, readonly [string, RegExp]>> = {
  MCP: [
    "apps/api/src/main.ts",
    /app\.on\(\["GET", "DELETE", "POST"\], "\/mcp"/,
  ],
  CLI: ["packages/sdk/cli/package.json", /"nech": "\.\/dist\/nech\.js"/],
  "REST API": ["apps/api/src/main.ts", /app\.get\("\/openapi\.json"/],
  Webhooks: ["packages/protocols/src/webhook.ts", /webhook-signature/],
  A2A: ["packages/protocols/src/a2a.ts", /A2A_PROTOCOL_VERSION = "0\.3\.0"/],
  "Invitation link": ["apps/app/src/app/connect/[token]/page.tsx", /Connect/],
  WebMCP: ["apps/app/src/lib/webmcp-guest.ts", /registerTool/],
  Portal: ["apps/app/src/app/login/page.tsx", /Login/],
  "Guest page": ["apps/app/src/app/guest/page.tsx", /GuestWebView/],
  "Email and Telegram": ["apps/api/src/adapters.ts", /telegram/],
};

function readRepoFile(path: string): string {
  return readFileSync(resolve(REPO_ROOT, path), "utf8");
}

const ways = WAYS_IN.flatMap((group) => group.ways);

test("[control:marketing-ways-in] each way in on the page is a door that the code has", () => {
  expect(ways.map(({ name }) => name)).toEqual(Object.keys(DOORS_IN_CODE));
  for (const [name, [path, evidence]] of Object.entries(DOORS_IN_CODE))
    expect([name, evidence.test(readRepoFile(path))]).toEqual([name, true]);
});

test("each way in that has a guide links to a docs page that exists", () => {
  const guides = ways.flatMap(({ href }) =>
    href?.startsWith("/docs/") ? [href] : [],
  );
  expect(guides).toHaveLength(7);
  for (const href of guides)
    expect([
      href,
      existsSync(resolve(REPO_ROOT, `apps/web/src/app${href}/page.tsx`)),
    ]).toEqual([href, true]);
});

test("the limits of a way in stand next to its name", () => {
  const purposes = Object.fromEntries(
    ways.map(({ name, purpose }) => [name, purpose]),
  );
  expect(purposes.WebMCP).toContain("where the browser supports it");
  expect(purposes["Email and Telegram"]).toContain("once your workspace");
  expect(purposes["Invitation link"]).toContain("You approve it first");
  expect(purposes.Webhooks).toContain("Your bridge starts the agent");
});

test("the section lists the three groups under one heading", () => {
  const html = renderToStaticMarkup(createElement(WaysIn));
  expect(html.match(/<h2/g)).toHaveLength(1);
  expect(
    [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map(([, label]) => label),
  ).toEqual(["Your agents", "Their agents", "People"]);
});
