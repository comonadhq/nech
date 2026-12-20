import type { ReactNode } from "react";
import { DocsNav } from "../../components/docs-nav";

export default function DocsLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <DocsNav />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
