"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

function pathMatches(pathname: string, href: string): boolean {
  if (!href.startsWith("/")) return false;
  if (href === "/docs")
    return pathname === "/docs" || pathname.startsWith("/docs/");
  if (href === "/updates")
    return pathname === "/updates" || pathname.startsWith("/updates/");
  return pathname === href;
}

export function CurrentLink({
  href,
  className,
  children,
}: {
  readonly href: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const current = pathMatches(pathname, href);
  return (
    <a
      href={href}
      className={className}
      aria-current={current ? "page" : undefined}
    >
      {children}
    </a>
  );
}
