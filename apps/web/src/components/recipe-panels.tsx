"use client";

import { onFirstUse } from "./docs/first-use";

export const RecipePanels = onFirstUse(
  async () => (await import("./docs/recipe-tabs")).RecipeTabs,
  () => null,
);
