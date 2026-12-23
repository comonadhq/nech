"use client";

import { lazy, Suspense } from "react";

const RecipeTabs = lazy(async () => ({
  default: (await import("./recipe-tabs")).RecipeTabs,
}));

export function LazyRecipeTabs() {
  return (
    <Suspense>
      <RecipeTabs />
    </Suspense>
  );
}
