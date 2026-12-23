import type { ReactNode } from "react";
import { SiteShell } from "../../components/site-header";

export default function StatusLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return <SiteShell>{children}</SiteShell>;
}
