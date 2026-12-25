"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function FooterLink({
  href,
  children,
}: {
  readonly href: string;
  readonly children: ReactNode;
}) {
  return (
    <a href={href} aria-current={usePathname() === href ? "page" : undefined}>
      {children}
    </a>
  );
}
