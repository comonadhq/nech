import { expect, test } from "bun:test";
import { GET as health } from "../src/app/api/health/route";
import { GET as ready } from "../src/app/api/ready/route";

test("[control:b24-app-health] readiness depends on the API health response and liveness is independent", async () => {
  let status = 200;
  const paths: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      paths.push(new URL(request.url).pathname);
      if (status === 504) await Bun.sleep(1500);
      return new Response("private upstream detail", {
        status: status === 504 ? 200 : status,
      });
    },
  });
  const original = process.env.NECH_API_URL;
  const secret = process.env.NECH_OAUTH_COOKIE_SECRET;
  try {
    process.env.NECH_API_URL = server.url.origin;
    const live = health();
    expect(live.status).toBe(200);
    expect(live.headers.get("cache-control")).toBe("no-store");
    expect(await live.json()).toEqual({ ok: true });
    expect(paths).toEqual([]);
    for (status of [200, 201, 503, 504]) {
      const response = await ready();
      const ok = status === 200;
      expect(response.status).toBe(ok ? 200 : 503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        ok,
        checks: { api: ok, typedText: true },
      });
    }
    status = 200;
    process.env.NECH_OAUTH_COOKIE_SECRET = "too short";
    expect(await (await ready()).json()).toEqual({
      ok: true,
      checks: { api: true, typedText: false },
    });
    expect(paths).toEqual(Array(5).fill("/health"));
  } finally {
    if (secret === undefined) delete process.env.NECH_OAUTH_COOKIE_SECRET;
    else process.env.NECH_OAUTH_COOKIE_SECRET = secret;
    if (original === undefined) delete process.env.NECH_API_URL;
    else process.env.NECH_API_URL = original;
    await server.stop(true);
  }
});
