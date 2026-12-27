import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { doesMiddlewareMatch } from "./support/middleware-match";

const TOOL = ["next", "experimental", "testing", "server"].join("/");
const PLACE_OF_SECOND_CONTEXTS = "vendored/contexts";

test("[control:next-test-tool] only the helper loads the test tool of Next.js, and a mounted router stays in reach after it", () => {
  const users = readdirSync(import.meta.dir, {
    recursive: true,
    encoding: "utf8",
  }).filter(
    (file) =>
      /\.tsx?$/u.test(file) &&
      readFileSync(join(import.meta.dir, file), "utf8").includes(TOOL),
  );
  expect(users).toEqual(["support/middleware-match.ts"]);
  expect(
    doesMiddlewareMatch({ config: { matcher: ["/w/:path*"] }, url: "/w/a" }),
  ).toBe(true);
  expect(String(Module.prototype.require)).not.toContain(
    PLACE_OF_SECOND_CONTEXTS,
  );
});
