"use client";

import * as React from "react";

export function useWrittenBefore(
  field: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  value: string,
  onChange: (value: string) => void,
): void {
  const mounted = React.useRef({ value, onChange });
  React.useLayoutEffect(() => {
    const written = field.current?.value ?? "";
    if (mounted.current.value === "" && written !== "")
      mounted.current.onChange(written);
  }, [field]);
}
