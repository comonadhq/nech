import { describe, expect, test } from "bun:test";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Combobox,
  ComboboxInput,
  Command,
  CommandInput,
  CompactInput,
  Input,
  Textarea,
  TriggerMenu,
  TriggerMenuInput,
} from "../src";

const autoCompleteOf = (field: React.ReactElement): string | undefined =>
  /<(?:input|textarea)[^>]* autocomplete="([^"]*)"/iu.exec(
    renderToStaticMarkup(field),
  )?.[1];

const FIELDS: readonly (readonly [string, React.ReactElement])[] = [
  ["Input", <Input key="field" />],
  ["CompactInput", <CompactInput key="field" />],
  ["Textarea", <Textarea key="field" />],
  [
    "ComboboxInput",
    <Combobox key="field">
      <ComboboxInput />
    </Combobox>,
  ],
  [
    "CommandInput",
    <Command key="field">
      <CommandInput />
    </Command>,
  ],
  [
    "TriggerMenuInput",
    <TriggerMenu key="field" triggers={[]}>
      <TriggerMenuInput />
    </TriggerMenu>,
  ],
  [
    "TriggerMenuInput that grows",
    <TriggerMenu key="field" triggers={[]}>
      <TriggerMenuInput autoResize />
    </TriggerMenu>,
  ],
];

describe("[control:no-copy-fields] a field tells the browser to keep no copy of its text", () => {
  test.each(FIELDS)("%s", (_name, field) => {
    expect(autoCompleteOf(field)).toBe("off");
  });

  test("a field for a name or an email says what it wants", () => {
    expect(autoCompleteOf(<Input autoComplete="email" />)).toBe("email");
  });
});
