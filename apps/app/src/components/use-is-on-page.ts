"use client";

import * as React from "react";

export function useIsOnPage(): React.RefObject<boolean> {
  const isOnPage = React.useRef(false);
  React.useEffect(() => {
    isOnPage.current = true;
    return () => {
      isOnPage.current = false;
    };
  }, []);
  return isOnPage;
}
