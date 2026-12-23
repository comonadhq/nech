"use client";

import { lazy } from "react";

export const LazyRecipeTabs = lazy(async () => {
  const { RecipeTabs } = await import("./recipe-tabs");
  return { default: RecipeTabs };
});
