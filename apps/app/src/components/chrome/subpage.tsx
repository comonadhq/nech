"use client";

import { Badge, CompactButton, ListPage, cn } from "@nech/ui";
import { Plus, SlidersHorizontal } from "lucide-react";
import { usePathname } from "next/navigation";
import * as React from "react";
import { FramePageBar, useFrameNavigation } from "./frame-page-bar";
import { WorkspacePageTabs } from "./workspace-page-tabs";

export function CreateButton({
  label,
  ...props
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <CompactButton {...props}>
      <Plus aria-hidden className="size-5" />
      <span className="max-md:sr-only">{label}</span>
    </CompactButton>
  );
}

interface Filters {
  readonly fields: React.ReactNode;
  readonly count: number;
  readonly clear: () => void;
}

export function Subpage({
  title,
  actions,
  facts,
  filters,
  embedded,
  children,
  className,
}: {
  readonly title: string;
  readonly actions?: React.ReactNode;
  readonly facts?: React.ReactNode;
  readonly filters?: Filters | undefined;
  readonly embedded?: boolean;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  const navigation = useFrameNavigation();
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const panel = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const pageActions = (
    <>
      {filters ? (
        <CompactButton
          ref={trigger}
          variant="secondary"
          className="md:hidden"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <SlidersHorizontal aria-hidden className="size-4" />
          <span className={filters.count ? "sr-only" : "max-[23rem]:sr-only"}>
            Filter
          </span>
          {filters.count ? <Badge>{filters.count}</Badge> : null}
        </CompactButton>
      ) : null}
      {actions}
    </>
  );
  const body = (
    <div
      className={cn("mx-auto max-w-6xl space-y-4 px-4 py-3 md:p-5", className)}
    >
      {embedded ? (
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{title}</h2>
          <div className="flex gap-2">{pageActions}</div>
        </div>
      ) : null}
      {filters ? (
        <div ref={panel} className={cn("space-y-3", !open && "max-md:hidden")}>
          {filters.fields}
          <div className="flex gap-2 empty:hidden">
            <CompactButton
              className="md:hidden"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              Show results
            </CompactButton>
            {filters.count ? (
              <CompactButton variant="secondary" onClick={filters.clear}>
                Clear filters
              </CompactButton>
            ) : null}
          </div>
        </div>
      ) : null}
      {children}
    </div>
  );
  if (embedded) return body;
  return (
    <div className="h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))]">
      <ListPage
        bar={
          <FramePageBar
            title={title}
            wayOut="back"
            hasSearch
            isTitleFirst={facts === undefined}
            facts={facts}
            actions={pageActions}
          />
        }
        filterLine={
          navigation ? (
            <WorkspacePageTabs
              groups={navigation.phoneGroups}
              pathname={pathname}
            />
          ) : null
        }
      >
        {body}
      </ListPage>
    </div>
  );
}
