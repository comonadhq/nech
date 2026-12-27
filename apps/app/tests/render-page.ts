import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { DecisionStoresProvider } from "../src/components/home/decision-store";

const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

export function renderPage(
  page: ReactElement,
  client: QueryClient = new QueryClient(),
): string {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: ROUTER },
      createElement(NuqsTestingAdapter, {
        children: createElement(
          QueryClientProvider,
          { client },
          createElement(
            ChatMemoryProvider,
            null,
            createElement(DecisionStoresProvider, null, page),
          ),
        ),
      }),
    ),
  );
}
