"use client";

import { Button } from "@nech/ui";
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
      className="flex gap-1 overflow-x-auto border-b border-edge bg-surface px-4 py-1.5 sm:px-6"
    >
      {group.views.map(({ name, href }) => {
        const isActive = href === pathname;
        return (
          <Button
            key={href}
            variant="ghost"
            size="sm"
            aria-current={isActive ? "page" : undefined}
            render={<Link href={href} />}
            className={
              isActive ? "shrink-0 bg-surface-hover text-ink" : "shrink-0"
            }
          >
            {name}
          </Button>
        );
      })}
    </nav>
  );
}
