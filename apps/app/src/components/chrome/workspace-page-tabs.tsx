"use client";

import { CompactButton, cn } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import type { NavigationGroup } from "../../lib/navigation-model";

export function WorkspacePageTabs({
  groups,
  pathname,
}: {
  readonly groups: readonly NavigationGroup[];
  readonly pathname: string | null;
}): React.JSX.Element | null {
  const group = groups.find(({ views }) =>
    views.some(({ href }) => href === pathname),
  );
  const isHome = group?.id === "home" && group.href === pathname;
  if (
    group === undefined ||
    (group.id === "settings" && group.href === pathname) ||
    isHome ||
    group.views.length < 2
  )
    return null;
  return (
    <nav
      aria-label={`${group.name} pages`}
      className={cn(
        "flex shrink-0 gap-1 overflow-x-auto border-b border-edge bg-surface px-2 md:px-4 md:py-1",
        group.id === "settings" && "max-md:hidden",
      )}
    >
      {group.views.map(({ name, href }) => {
        const isActive = href === pathname;
        return (
          <CompactButton
            key={href}
            variant="ghost"
            aria-current={isActive ? "page" : undefined}
            render={<Link href={href} />}
            className={
              isActive ? "shrink-0 bg-surface-hover text-ink" : "shrink-0"
            }
          >
            {name}
          </CompactButton>
        );
      })}
    </nav>
  );
}
