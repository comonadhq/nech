import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export interface ReferenceEntry {
  readonly id?: string;
  readonly label: string;
  readonly name: ReactNode;
  readonly access: string;
  readonly detail: ReactNode;
  readonly code: string;
}

export const REFERENCE_ROW_CLASS =
  "group grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-none py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]";

export function ReferenceRow({
  name,
  access,
}: Pick<ReferenceEntry, "name" | "access">) {
  return (
    <>
      <span className="flex min-w-0 items-baseline gap-3 font-mono text-sm sm:text-[0.9375rem]">
        {name}
      </span>{" "}
      <span className="col-start-1 font-mono text-[0.8125rem] font-normal text-ink-muted group-has-[.docs-method]:pl-19 sm:col-start-auto sm:group-has-[.docs-method]:pl-0">
        {access}
      </span>
      <ChevronDown
        aria-hidden="true"
        className="col-start-2 row-start-1 size-4 text-ink-muted transition-transform group-aria-expanded:rotate-180 sm:col-start-3 forced-colors:text-inherit"
      />
    </>
  );
}
