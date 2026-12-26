import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

test("[control:no-copy-wall] each field that a person types into gives up a text that nobody typed", () => {
  const root = resolve(import.meta.dir, "..", "src", "components");
  const fields = readdirSync(root)
    .toSorted()
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => [file, readFileSync(join(root, file), "utf8")] as const)
    .filter(([, source]) =>
      /<Ui(?:Input|Textarea|ComboboxInput|CommandInput|TriggerMenuInput)\n/u.test(
        source,
      ),
    );
  expect(fields.map(([file]) => file)).toEqual([
    "combobox.tsx",
    "command.tsx",
    "input.tsx",
    "textarea.tsx",
    "trigger-menu.tsx",
  ]);
  for (const [file, source] of fields)
    expect([file, source.includes("ref={useOnlyTypedText(ref)}")]).toEqual([
      file,
      true,
    ]);
});
