"use client";

import {
  createColorScheme,
  createLocalStorage,
  type ColorSchemeValue,
} from "@ui-sdk/core";
import { Preferences, usePreference } from "@ui-sdk/react/preferences";
import type * as React from "react";

const colorScheme = createColorScheme({
  storage: createLocalStorage("nech.color-scheme"),
  global: true,
});

export function ColorSchemeProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return <Preferences preferences={[colorScheme]}>{children}</Preferences>;
}

export function useColorScheme(): readonly [
  ColorSchemeValue,
  (value: ColorSchemeValue) => void,
] {
  const { value } = usePreference(colorScheme);
  return [
    value,
    (next) => {
      colorScheme.set(next);
    },
  ];
}

export type { ColorSchemeValue };
