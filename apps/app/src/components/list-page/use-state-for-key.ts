"use client";

import * as React from "react";

export function useStateForKey<Value>(
  key: string,
  initial: Value,
): readonly [Value, (next: (value: Value) => Value) => void] {
  const [state, setState] = React.useState({ key, value: initial });
  if (state.key !== key) setState({ key, value: initial });
  const change = React.useCallback(
    (next: (value: Value) => Value) =>
      setState((before) => ({ ...before, value: next(before.value) })),
    [],
  );
  return [state.key === key ? state.value : initial, change];
}
