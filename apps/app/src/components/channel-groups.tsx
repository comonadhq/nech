"use client";
import {
  Badge,
  Collapsible,
  CollapsibleTrigger,
  CollapsiblePanel,
} from "@nech/ui";
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { groupChannels } from "../lib/channel-groups";

function ChannelGroup({
  path,
  unread,
  sidebar,
  children,
}: {
  readonly path: string;
  readonly unread: number;
  readonly sidebar: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <li>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          title={path}
          className={
            sidebar
              ? "min-h-11 justify-start gap-1.5 px-2 text-xs text-sidebar-muted hover:text-sidebar-ink"
              : "min-h-11 justify-start gap-2 px-4 text-sm text-ink-secondary"
          }
        >
          <ChevronRight
            aria-hidden="true"
            className={
              open ? "size-3.5 shrink-0 rotate-90" : "size-3.5 shrink-0"
            }
          />
          <span className="min-w-0 truncate">
            {path.replaceAll("/", " / ")}
          </span>
          {!open && unread > 0 ? (
            <Badge tone="accent" className="ml-auto shrink-0">
              {unread}
              <span className="sr-only"> unread</span>
            </Badge>
          ) : null}
        </CollapsibleTrigger>
        <CollapsiblePanel className="mt-0">
          <ul className={sidebar ? "space-y-1 pl-3" : "pl-4"}>{children}</ul>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}

export function groupedRows<
  T extends {
    readonly groupPath?: string | null;
    readonly unreadCount?: number;
  },
>(items: readonly T[], sidebar: boolean, row: (item: T) => ReactNode) {
  const { top, groups } = groupChannels(items);
  return [
    ...top.map(row),
    ...groups.map(({ path, items, unread }) => (
      <ChannelGroup key={path} path={path} unread={unread} sidebar={sidebar}>
        {items.map(row)}
      </ChannelGroup>
    )),
  ];
}
