"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { useState } from "react";
import { CopyCode } from "./copy-code";
import {
  REFERENCE_ITEM_CLASS,
  REFERENCE_ROW_CLASS,
  ReferenceRow,
  ReferenceSummary,
  type ReferenceItem,
} from "./reference-row";

type CodeOf = (id: string) => string;

function SchemaCode({
  id,
  label,
  codeOf,
}: {
  readonly id: string;
  readonly label: string;
  readonly codeOf: CodeOf;
}) {
  const [code] = useState(() => codeOf(id));
  return <CopyCode label={label} language="json" code={code} />;
}

export function ReferenceEntries({
  entries,
  codeOf,
}: {
  readonly entries: readonly ReferenceItem[];
  readonly codeOf: CodeOf;
}) {
  return entries.map(({ id, summary, note, ...row }) => (
    <Collapsible
      key={id}
      id={id}
      defaultOpen={false}
      className={REFERENCE_ITEM_CLASS}
    >
      <CollapsibleTrigger className={REFERENCE_ROW_CLASS}>
        <ReferenceRow {...row} />
      </CollapsibleTrigger>
      <ReferenceSummary summary={summary} />
      <CollapsiblePanel keepMounted className="mt-3 text-base text-ink">
        {note}
        <SchemaCode id={id} label={row.name} codeOf={codeOf} />
      </CollapsiblePanel>
    </Collapsible>
  ));
}
