"use client";

import * as React from "react";

const NeedsYouContext = React.createContext<number | null>(null);

export const NeedsYouCountProvider = NeedsYouContext.Provider;

export function useNeedsYouCount(): number | null {
  return React.useContext(NeedsYouContext);
}
