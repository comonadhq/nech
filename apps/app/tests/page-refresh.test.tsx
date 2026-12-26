import { expect, test } from "bun:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import * as React from "react";
import {
  PageRefreshProvider,
  usePageRefresh,
} from "../src/components/chrome/page-refresh";
import { startSmallDom } from "./support/small-dom";

const openRoot = startSmallDom();

function RefreshButton(): React.JSX.Element {
  const refresh = usePageRefresh();
  return (
    <button
      type="button"
      onClick={() => {
        refresh();
        refresh();
        refresh();
      }}
    >
      Three at once
    </button>
  );
}

test("[control:page-refresh-one] while the page loads its data again, all other wishes become one more refresh after it", async () => {
  const answers: PromiseWithResolvers<void>[] = [];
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
        <RefreshButton />
      </PageRefreshProvider>
    </AppRouterContext.Provider>,
    () => false,
  );
  await app.press("Three at once");
  expect(answers).toHaveLength(1);
  answers[0]?.resolve();
  await app.settle();
  await app.settle();
  expect(answers).toHaveLength(2);
  answers[1]?.resolve();
  await app.settle();
  await app.settle();
  expect(answers).toHaveLength(2);
  await app.press("Three at once");
  expect(answers).toHaveLength(3);
});
