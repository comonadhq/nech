"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { CopyCode } from "./copy-code";
import {
  REFERENCE_ROW_CLASS,
  ReferenceRow,
  type ReferenceEntry,
} from "./reference-row";

export function ReferenceEntries({
  entries,
}: {
  readonly entries: readonly ReferenceEntry[];
}) {
  return entries.map(({ id, label, name, access, detail, code }) => (
    <Collapsible
      key={label}
      {...(id === undefined ? {} : { id })}
      defaultOpen={false}
      className="border-b border-edge"
    >
      <CollapsibleTrigger className={REFERENCE_ROW_CLASS}>
        <ReferenceRow name={name} access={access} />
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted className="mt-0 pb-5 text-base text-ink">
        {detail}
        <CopyCode label={label} language="json" code={code} />
      </CollapsiblePanel>
    </Collapsible>
  ));
}
