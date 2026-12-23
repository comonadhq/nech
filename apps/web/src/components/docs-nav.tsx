"use client";

import { usePathname } from "next/navigation";
import { currentDocsPage, DOCS_GROUPS } from "./docs/docs-pages";

const ROW_MARGIN = 40;

export function normalizeDocsPathname(rawPathname: string | null): string {
  if (rawPathname === null || rawPathname === "" || rawPathname === "/") {
    return "/docs";
  }
  return rawPathname;
}

function showInRow(entry: HTMLElement | null): void {
  const row = entry?.closest("nav");
  if (!entry || !row) return;
  row.scrollLeft +=
    entry.getBoundingClientRect().left -
    row.getBoundingClientRect().left -
    ROW_MARGIN;
}

export function DocsNav() {
  const currentPage = currentDocsPage(normalizeDocsPathname(usePathname()));
  return (
    <nav
      aria-label="Documentation navigation"
      data-testid="docs-subnav"
      className="docs-nav"
    >
      {DOCS_GROUPS.map(({ label, pages }) => (
        <div key={label} className="shrink-0">
          <p aria-hidden="true" className="docs-nav-label">
            {label}
          </p>
          <ul aria-label={label} className="flex lg:block">
            {pages.map((page) => {
              const { href, icon: Icon } = page;
              const isCurrent = page === currentPage;
              return (
                <li key={href} ref={isCurrent ? showInRow : null}>
                  <a
                    href={href}
                    aria-current={isCurrent ? "page" : undefined}
                    className="docs-nav-link"
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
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
