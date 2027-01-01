"use client";

import type { DataBlockDto, JsonValue } from "@nech/contracts";
import {
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { ChevronDown, Copy } from "lucide-react";
import { useState, useEffect } from "react";

function Value({ value }: { readonly value: JsonValue }) {
  if (value === null) return <>—</>;
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>;
  if (typeof value !== "object")
    return (
      <span className="whitespace-pre-wrap">{value === "" ? '""' : value}</span>
    );
  const entries = Object.entries<JsonValue>(value);
  if (!entries.length)
    return <>{Array.isArray(value) ? "Empty list" : "Empty object"}</>;
  if (
    Array.isArray(value) &&
    entries.length <= 5 &&
    entries.every(([, v]) => v === null || typeof v !== "object")
  )
    return (
      <ul className="flex flex-wrap gap-1">
        {entries.map(([k, v]) => (
          <li
            className="min-w-0 rounded-md bg-surface-subtle px-2 py-0.5"
            key={k}
          >
            <Value value={v} />
          </li>
        ))}
      </ul>
    );
  return (
    <Collapsible>
      <CollapsibleTrigger className="group w-auto text-ink-secondary">
        Details ({entries.length})
        <ChevronDown
          aria-hidden
          className="size-4 group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="space-y-2 border-l border-edge pl-2">
          {entries.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-ink-secondary">
                {Array.isArray(value) ? Number(k) + 1 : k || '""'}
              </dt>
              <dd className="text-ink">
                <Value value={v} />
              </dd>
            </div>
          ))}
        </dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function StructuredDataCard({
  block,
}: {
  readonly block: DataBlockDto;
}) {
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(""), 2500);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(block.data, null, 2));
      setResult("Copied");
    } catch {
      setResult(
        "Nech could not copy the data. Allow clipboard access and try again.",
      );
    }
  }
  return (
    <div
      data-testid="structured-data-card"
      className="@container my-1 min-w-0 max-w-xl rounded-xl border border-edge bg-surface text-sm text-ink [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-edge bg-surface-subtle px-3 py-2">
        <div className="min-w-0 flex-1 basis-36">
          <p className="font-semibold">{block.title ?? "Structured data"}</p>
          {block.schema ? (
            <p className="text-xs text-ink-secondary">{block.schema}</p>
          ) : null}
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={copy}>
          <Copy aria-hidden className="size-3.5" />
          Copy JSON
        </Button>
        <span
          aria-live="polite"
          className={result ? "text-xs text-ink-secondary" : "sr-only"}
        >
          {result}
        </span>
      </div>
      <dl className="divide-y divide-edge px-3">
        {Object.entries(block.data).map(([key, value]) => (
          <div
            className="grid min-w-0 gap-0.5 py-2 @sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @sm:gap-4"
            key={key}
          >
            <dt className="whitespace-pre-wrap text-ink-secondary">
              {key || '""'}
            </dt>
            <dd className="min-w-0 font-medium tabular-nums">
              <Value value={value} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
