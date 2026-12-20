"use client";

import { cn } from "@nech/ui";
import { usePathname } from "next/navigation";
import type * as React from "react";

const DOCS_NAV_ITEMS = [
  { href: "/docs", label: "Overview", exact: true },
  { href: "/docs/agents", label: "Agent guides", exact: false },
  { href: "/docs/agents/communication", label: "Communication", exact: true },
  { href: "/docs/shareable-links", label: "Shareable links", exact: true },
  { href: "/docs/quickstarts", label: "Quickstarts", exact: true },
  { href: "/docs/mcp", label: "MCP tools", exact: true },
  { href: "/docs/api", label: "API reference", exact: true },
  { href: "/docs/cli", label: "CLI", exact: true },
  { href: "/docs/security", label: "Security", exact: true },
] as const;

export function normalizeDocsPathname(rawPathname: string | null): string {
  if (rawPathname === null || rawPathname === "" || rawPathname === "/") {
    return "/docs";
  }
  return rawPathname;
}

export function DocsNav(): React.JSX.Element {
  const pathname = normalizeDocsPathname(usePathname());

  return (
    <nav
      aria-label="Documentation navigation"
      data-testid="docs-subnav"
      className="mb-6 border-b border-edge pb-4"
    >
      <ul className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {DOCS_NAV_ITEMS.map((item) => {
          const isActive = item.exact
            ? pathname === item.href
            : pathname === item.href ||
              (pathname.startsWith(`${item.href}/`) &&
                pathname !== "/docs/agents/communication");
          return (
            <li key={item.href}>
              <a
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 text-sm font-medium no-underline transition-colors",
                  isActive
                    ? "border-accent/30 bg-accent-subtle text-ink"
                    : "border-edge bg-surface text-ink-muted hover:bg-surface-hover hover:text-ink",
                )}
              >
                {item.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
