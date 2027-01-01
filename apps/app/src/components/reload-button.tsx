"use client";

import { Button } from "@nech/ui";
import type * as React from "react";

export function ReloadButton({
  children,
}: {
  readonly children: string;
}): React.JSX.Element {
  return (
    <Button
      size="lg"
      variant="secondary"
      onClick={() => window.location.reload()}
    >
      {children}
    </Button>
  );
}
