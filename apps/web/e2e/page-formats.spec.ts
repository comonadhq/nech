import { expect, test } from "@playwright/test";
import { readSitemapPaths } from "./support/landing";

const ADDRESSES = [
  ["/terms", 200],
  ["/docs/mcp/full", 404],
  ["/docs%2Fmcp", 404],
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

test("[control:public-accept] each page of the sitemap answers 200 as HTML and as Markdown", async ({
  page,
}) => {
  const wrong: string[] = [];
  const paths = await readSitemapPaths(page);
  for (const path of paths)
    for (const format of ["text/html", "text/markdown"]) {
      const answer = await page.request.get(path, {
        headers: { accept: format },
      });
      const type = answer.headers()["content-type"] ?? "no type";
      if (answer.status() !== 200 || !type.startsWith(format))
        wrong.push(`${path} for ${format}: ${answer.status()} ${type}`);
    }
  expect(paths).toContain("/docs/api/messages");
  expect(wrong).toEqual([]);
});
