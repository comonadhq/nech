"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { useState } from "react";
import { partLabel } from "../../lib/public-page/reference";
import { CopyCode } from "./copy-code";
import {
  REFERENCE_ITEM_CLASS,
  REFERENCE_ROW_CLASS,
  ReferenceRow,
  ReferenceSummary,
  RowArrow,
  type ReferenceItem,
} from "./reference-row";

export type CodeOf = (id: string, part: number) => string;

interface SchemaPlace {
  readonly id: string;
  readonly part: number;
  readonly label: string;
  readonly codeOf: CodeOf;
}

function SchemaCode({ id, part, label, codeOf }: SchemaPlace) {
  const [code] = useState(() => codeOf(id, part));
  return (
    <div className="docs-code-window">
      <CopyCode label={label} language="json" code={code} />
    </div>
  );
}

function ClosedPart({
  title,
  detail,
  ...schema
}: SchemaPlace & ReferenceItem["parts"][number]) {
  return (
    <Collapsible defaultOpen={false} className="border-t border-edge">
      <CollapsibleTrigger className="group items-center rounded-none py-3 text-base">
        <span className="min-w-0">
          {title}{" "}
          <span className="ml-2 text-sm font-normal text-ink-muted">
            {detail}
          </span>
        </span>
        <RowArrow />
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted className="mt-0 pb-3">
        <SchemaCode {...schema} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function ReferenceEntries({
  entries,
  codeOf,
}: {
  readonly entries: readonly ReferenceItem[];
  readonly codeOf: CodeOf;
}) {
  return entries.map(({ id, route, summary, intro, parts, name, ...row }) => (
    <Collapsible
      key={id}
      id={id}
      defaultOpen={false}
      className={REFERENCE_ITEM_CLASS}
    >
      <CollapsibleTrigger className={REFERENCE_ROW_CLASS}>
        <ReferenceRow name={name} {...row} />
      </CollapsibleTrigger>
      <ReferenceSummary route={route} summary={summary} />
      <CollapsiblePanel keepMounted className="mt-3 text-base text-ink">
        {intro}
        {parts.length === 0 ? (
          <SchemaCode id={id} part={0} label={name} codeOf={codeOf} />
        ) : (
          parts.map(({ title, detail }, part) => (
            <ClosedPart
              key={title}
              title={title}
              detail={detail}
              id={id}
              part={part}
              label={partLabel(title, name)}
              codeOf={codeOf}
            />
          ))
        )}
      </CollapsiblePanel>
    </Collapsible>
  ));
}
