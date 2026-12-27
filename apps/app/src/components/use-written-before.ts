"use client";

import * as React from "react";

export function useWrittenBefore(
  field: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  value: string,
  onWritten: (text: string) => void,
): void {
  const mounted = React.useRef({ value, onWritten });
  React.useLayoutEffect(() => {
    const written = field.current?.value ?? "";
    if (written !== "" && written !== mounted.current.value)
      mounted.current.onWritten(written);
  }, [field]);
}
