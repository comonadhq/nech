import { expect, test } from "bun:test";
import nextConfig from "../next.config";

test("app.nech.ai responses send X-Robots-Tag noindex", async () => {
  expect(nextConfig.headers).toBeDefined();
  const headers = await nextConfig.headers?.();
  expect(headers).toEqual(
    expect.arrayContaining([
      {
        source: "/",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
    ]),
  );
});
