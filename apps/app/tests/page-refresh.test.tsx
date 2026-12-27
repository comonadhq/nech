import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import * as React from "react";
import {
  PageRefreshProvider,
  usePageRefresh,
} from "../src/components/chrome/page-refresh";
import { startSmallDom } from "./support/small-dom";

const openRoot = startSmallDom();

function RefreshButton({
  finished,
}: {
  readonly finished: number[];
}): React.JSX.Element {
  const refresh = usePageRefresh();
  return (
    <button
      type="button"
      onClick={() => {
        for (const request of [1, 2, 3]) {
          void Promise.resolve(refresh()).then(() => {
            finished.push(request);
          });
        }
      }}
    >
      Three at once
    </button>
  );
}

test("[control:page-refresh-one] while the page loads its data again, all other wishes become one more refresh after it", async () => {
  const answers: PromiseWithResolvers<void>[] = [];
  const finished: number[] = [];
  const router = {
    back: () => {},
    forward: () => {},
    refresh: () => {
      const answer = Promise.withResolvers<void>();
      answers.push(answer);
      React.startTransition(() => answer.promise);
    },
    push: () => {},
    replace: () => {},
    prefetch: () => {},
    bfcacheId: "test",
  };
  const app = await openRoot(
    <AppRouterContext.Provider value={router}>
      <PageRefreshProvider>
        <RefreshButton finished={finished} />
      </PageRefreshProvider>
    </AppRouterContext.Provider>,
    () => false,
  );
  await app.press("Three at once");
  expect(answers).toHaveLength(1);
  expect(finished).toEqual([]);
  answers[0]?.resolve();
  await app.settle();
  await app.settle();
  expect(answers).toHaveLength(2);
  expect(finished).toEqual([1]);
  answers[1]?.resolve();
  await app.settle();
  await app.settle();
  expect(answers).toHaveLength(2);
  expect(finished).toEqual([1, 2, 3]);
  await app.press("Three at once");
  expect(answers).toHaveLength(3);
});

test("[control:page-refresh-callers] each page asks for its data with usePageRefresh, and only Reload workspace stands outside", () => {
  const root = resolve(import.meta.dir, "..", "src");
  const callers = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file))
    .flatMap((file) =>
      Array.from(
        readFileSync(join(root, file), "utf8").matchAll(
          /\brouter\??\.refresh\b|useRouter\(\)\.refresh\b|\brefresh\b[^;=]*\}\s*=\s*useRouter\(\)/gu,
        ),
        () => file,
      ),
    );
  expect(callers.sort()).toEqual([
    "components/chrome/page-refresh.tsx",
    "components/chrome/page-refresh.tsx",
    "components/workspace-chrome.tsx",
  ]);
});
