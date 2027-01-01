"use client";

import { keepOnlyTypedText } from "@nech/ui";
import * as React from "react";

const subscribeNever = (): (() => void) => () => undefined;

function readField(id: string): string {
  const field = document.getElementById(id);
  if (!(field instanceof HTMLInputElement)) return "";
  keepOnlyTypedText(field);
  return field.value;
}

export type EarlyText = readonly [text: string, keep: (text: string) => void];

export function useEarlyText(fieldId: string): EarlyText {
  const isFromServer = React.useSyncExternalStore(
    subscribeNever,
    () => false,
    () => true,
  );
  const [text, setText] = React.useState(() =>
    isFromServer ? "" : readField(fieldId),
  );
  const wasFromServer = React.useRef(isFromServer);
  React.useLayoutEffect(() => {
    if (!wasFromServer.current) return;
    wasFromServer.current = false;
    const early = readField(fieldId);
    if (early !== "") setText(early);
  }, [fieldId]);
  return [text, setText];
}
