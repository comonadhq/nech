"use client";

import { createLocalStorage, createPreference } from "@ui-sdk/core";
import { usePreference } from "@ui-sdk/react/preferences";

const sendKey = createPreference({
  values: ["enter", "mod-enter"],
  defaultValue: "enter",
  attribute: "data-send-key",
  storage: createLocalStorage("nech.send-key"),
});

export type SendKey = ReturnType<typeof sendKey.get>["value"];

export function useSendKey(): readonly [SendKey, (value: SendKey) => void] {
  const { value } = usePreference(sendKey);
  return [
    value,
    (next) => {
      sendKey.set(next);
    },
  ];
}
