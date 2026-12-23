"use client";

import { usePathname } from "next/navigation";
import type { FocusEvent, ReactNode } from "react";

const ROW_MARGIN = 40;

interface DocsNavGroup {
  readonly label: string;
  readonly pages: readonly {
    readonly href: string;
    readonly label: string;
    readonly icon: ReactNode;
  }[];
}

export function normalizeDocsPathname(rawPathname: string | null): string {
  if (rawPathname === null || rawPathname === "" || rawPathname === "/") {
    return "/docs";
  }
  return rawPathname;
}

export function currentDocsHref(
  pathname: string,
  groups: readonly {
    readonly pages: readonly { readonly href: string }[];
  }[],
): string {
  return groups
    .flatMap(({ pages }) => pages.map(({ href }) => href))
    .filter((href) => `${pathname}/`.startsWith(`${href}/`))
    .reduce(
      (deepest, href) => (href.length > deepest.length ? href : deepest),
      "",
    );
}

function showInRow(entry: HTMLElement | null): void {
  const row = entry?.closest("nav");
  if (!entry || !row) return;
  row.scrollLeft +=
    entry.getBoundingClientRect().left -
    row.getBoundingClientRect().left -
    ROW_MARGIN;
}

function showWhenTabbedTo({ currentTarget }: FocusEvent<HTMLElement>): void {
  if (currentTarget.matches(":focus-visible")) showInRow(currentTarget);
}

export function DocsNav({
  groups,
}: {
  readonly groups: readonly DocsNavGroup[];
}) {
  const currentHref = currentDocsHref(
    normalizeDocsPathname(usePathname()),
    groups,
  );
  return (
    <nav
      aria-label="Documentation navigation"
      data-testid="docs-subnav"
      className="docs-nav"
    >
      {groups.map(({ label, pages }) => (
        <div key={label} className="shrink-0">
          <p aria-hidden="true" className="docs-nav-label">
            {label}
          </p>
          <ul aria-label={label} className="flex lg:block">
            {pages.map((page) => {
              const isCurrent = page.href === currentHref;
              return (
                <li key={page.href} ref={isCurrent ? showInRow : null}>
                  <a
                    href={page.href}
                    aria-current={isCurrent ? "page" : undefined}
                    className="docs-nav-link"
                    onFocus={showWhenTabbedTo}
                  >
                    {page.icon}
                    {page.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
