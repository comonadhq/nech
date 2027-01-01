import { expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GET as health } from "../src/app/api/health/route";
import { GET as ready } from "../src/app/api/ready/route";
import Status from "../src/app/status/page";
import { parseStatusOrigins, probeStatus } from "../src/lib/status";

import Home from "../src/app/(marketing)/page";
import Docs from "../src/app/docs/page";
import Api from "../src/app/docs/api/page";
import Mcp from "../src/app/docs/mcp/page";
import Cli from "../src/app/docs/cli/page";
import Quickstarts from "../src/app/docs/quickstarts/page";
import Security from "../src/app/docs/security/page";
import ShareableLinks from "../src/app/docs/shareable-links/page";
import { REFERENCE } from "../src/lib/reference.generated";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

test("[control:b24-web-health] liveness and reference readiness return uncached flags", async () => {
  for (const [response, body] of [
    [health(), { ok: true }],
    [await ready(), { ok: true, checks: { reference: true } }],
  ] as const) {
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(body);
  }
});

test("[control:b24-status-page] probes configured origins once with bounded uncached requests and exposes only public flags", async () => {
  const origin = { name: "API", url: "https://private.test" };
  const webOrigin = { name: "App", url: "https://app.private.test/api/ready" };
  expect(parseStatusOrigins(JSON.stringify([origin, webOrigin]))).toEqual([
    origin,
    webOrigin,
  ]);
  for (const raw of [
    undefined,
    "{",
    "null",
    "{}",
    "[false]",
    JSON.stringify([origin, { name: "Bad" }]),
    ...[
      "ftp://private.test",
      "https://key@private.test",
      "https://private.test/?token=secret",
      "https://private.test/path",
    ].map((url) => JSON.stringify([{ name: "API", url }])),
  ]) {
    expect(parseStatusOrigins(raw)).toEqual([]);
  }
  for (const [response, expected] of [
    [Response.json({ ok: true }), "operational"],
    [Response.json({ ok: false }, { status: 503 }), "degraded"],
    [Response.json({ ok: false }), "degraded"],
    [new Response("private secret"), "unavailable"],
  ] as const) {
    let calls = 0;
    expect(
      await probeStatus(origin, async (url, init) => {
        calls++;
        expect(url).toBe("https://private.test/ready");
        expect(init.cache).toBe("no-store");
        expect(init.redirect).toBe("error");
        return response;
      }),
    ).toEqual({ name: "API", status: expected });
    expect(calls).toBe(1);
  }
  expect(
    await probeStatus(webOrigin, async (url, init) => {
      expect(url).toBe("https://app.private.test/api/ready");
      expect(init.redirect).toBe("error");
      return Response.json({ ok: true });
    }),
  ).toEqual({ name: "App", status: "operational" });
  const expired = AbortSignal.abort(
    new DOMException("private timeout secret", "TimeoutError"),
  );
  const timer = spyOn(AbortSignal, "timeout").mockReturnValue(expired);
  try {
    expect(
      await probeStatus(origin, async (_url, init) => {
        init.signal.throwIfAborted();
        return Response.json({ ok: true });
      }),
    ).toEqual({ name: "API", status: "unavailable" });
    expect(timer.mock.calls).toEqual([[2000]]);
  } finally {
    timer.mockRestore();
  }

  const original = process.env.NECH_STATUS_ORIGINS;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("private upstream secret"),
  });
  try {
    process.env.NECH_STATUS_ORIGINS = JSON.stringify([
      { name: "API", url: server.url.origin },
    ]);
    const html = renderToStaticMarkup(await Status());
    expect(html).toContain("API");
    expect(html).toContain("unavailable");
    expect(html).not.toContain("private");
    expect(html).not.toContain(server.url.host);
  } finally {
    if (original === undefined) delete process.env.NECH_STATUS_ORIGINS;
    else process.env.NECH_STATUS_ORIGINS = original;
    await server.stop(true);
  }
});

test("[control:b24-web-site] readers can reach every guide and inspect the complete references", async () => {
  const home = renderToStaticMarkup(Home());
  expect(home).toContain('href="/docs"');
  expect(home).toContain('href="https://status.nech.ai"');
  const hub = renderToStaticMarkup(Docs());
  for (const section of [
    "api",
    "mcp",
    "cli",
    "quickstarts",
    "security",
    "shareable-links",
  ])
    expect(hub).toContain('href="/docs/' + section + '"');
  const api = pageText(await serverHtml(Api()));
  expect(api).toContain("3.1.0");
  for (const path of Object.keys(REFERENCE.openapi.paths))
    expect(api).toContain(path);
  const directoryOf = (html: string) =>
    html.slice(html.indexOf('class="docs-directory"'));
  const mcp = directoryOf(await serverHtml(Mcp()));
  expect(mcp.match(/data-slot="collapsible-trigger"/g)).toHaveLength(111);
  for (const tool of REFERENCE.mcpTools) expect(mcp).toContain(tool.name);
  expect(mcp).toContain("messages:read");
  const cli = directoryOf(await serverHtml(Cli()));
  expect(cli.match(/data-slot="collapsible-trigger"/g)).toHaveLength(115);
  for (const operation of REFERENCE.cliOperations)
    expect(cli).toContain(operation.id);
  const starts = renderToStaticMarkup(Quickstarts());
  for (const name of ["ChatGPT", "Grok", "HTTP agents", "nech whoami"])
    expect(starts).toContain(name);
  const residency = renderToStaticMarkup(Security());
  for (const fact of [
    "lhr1",
    "Fly.io",
    "Supabase",
    "Trigger.dev",
    "Telegram",
    "Stripe",
    "NECH_RESIDENCY_ENFORCE",
    "NECH_AI_OFFLINE=1",
  ])
    expect(residency).toContain(fact);
  const shareLinks = renderToStaticMarkup(ShareableLinks());
  for (const fact of [
    "Shareable WebMCP Links",
    "window.toolManager",
    "document.modelContext",
    "navigator.modelContext",
    "consequentialHint",
    "untrustedContentHint",
    "create_share_link",
    "invitations:write",
    "AES-256-GCM",
    "thread_only",
    "Memory Records",
  ])
    expect(shareLinks).toContain(fact);
});
