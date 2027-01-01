import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { TYPED_TEXT_SCRIPT } from "@nech/ui";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RootLayout from "../src/app/layout";
import { EARLY_PRESS_SCRIPT } from "../src/lib/early-press";
import { LOST_PAGE_SCRIPT } from "../src/lib/lost-page";
import { isRecord } from "../src/lib/shared";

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

test("[control:no-copy-script] each page of the app notes what a person types before all other scripts", () => {
  const { props } = RootLayout({ children: "The page" });
  const parts = isRecord(props) ? props.children : null;
  const [head] = Array.isArray(parts) ? parts : [];
  expect(isValidElement(head) ? renderToStaticMarkup(head) : null).toBe(
    `<head>${[TYPED_TEXT_SCRIPT, EARLY_PRESS_SCRIPT, LOST_PAGE_SCRIPT].map((script) => `<script>${script}</script>`).join("")}</head>`,
  );
});
