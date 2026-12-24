import { expect, test } from "@playwright/test";

const ADDRESSES = [
  ["/terms", 200],
  ["/docs/mcp/full", 404],
  ["/%74erms", 404],
  ["/%E0%A4%A", 404],
  ["/MD/home", 404],
] as const;

for (const [address, status] of ADDRESSES)
  test(`[control:public-accept] the built site answers ${status} for ${address} in both formats`, async ({
    request,
  }) => {
    for (const format of ["text/html", "text/markdown"]) {
      const answer = await request.get(address, {
        headers: { accept: format },
        timeout: 10_000,
      });
      expect([answer.status(), answer.headers()["content-type"]]).toEqual([
        status,
        `${format}; charset=utf-8`,
      ]);
    }
  });
