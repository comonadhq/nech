import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

test("[control:no-copy-exceptions] only a name, an email and a password ask the browser for help", () => {
  const root = resolve(import.meta.dir, "..", "src");
  const wishes = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file))
    .flatMap((file) =>
      [
        ...readFileSync(join(root, file), "utf8").matchAll(
          /autoComplete(?:=|:)\s*(\S+)/gu,
        ),
      ].map(([, value = ""]) => `${file.split("/").at(-1)} ${value}`),
    )
    .filter((wish) => !wish.endsWith('"off"'))
    .toSorted();
  expect(wishes).toEqual([
    'connect-join-form.tsx "name"',
    'create-workspace-form.tsx "name"',
    'invite-accept-view.tsx "name"',
    'login-form.tsx "current-password"',
    'login-form.tsx "email"',
    'login-form.tsx "email"',
    'login-form.tsx "new-password"',
  ]);
});
