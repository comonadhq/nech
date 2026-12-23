import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@nech/ui";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export function ReferenceEntry({
  name,
  access,
  children,
}: {
  readonly name: ReactNode;
  readonly access: string;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible defaultOpen={false} className="border-b border-edge">
      <CollapsibleTrigger className="group grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-none py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <span className="flex min-w-0 items-baseline gap-3 font-mono text-sm sm:text-[0.9375rem]">
          {name}
        </span>{" "}
        <span className="col-start-1 font-mono text-[0.8125rem] font-normal text-ink-muted group-has-[.docs-method]:pl-19 sm:col-start-auto sm:group-has-[.docs-method]:pl-0">
          {access}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="col-start-2 row-start-1 size-4 text-ink-muted transition-transform group-aria-expanded:rotate-180 sm:col-start-3"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted className="mt-0 pb-5 text-base text-ink">
        {children}
      </CollapsiblePanel>
    </Collapsible>
  );
}
