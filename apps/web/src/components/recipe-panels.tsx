"use client";

import type { ReactNode } from "react";
import { isRecipeId } from "../lib/public-page/ids";
import { onFirstUse } from "./docs/first-use";

export const RecipePanels = onFirstUse<{ readonly children: ReactNode }>(
  async () => (await import("./docs/recipe-tabs")).RecipeTabs,
  ({ children }) => children,
  isRecipeId,
);
