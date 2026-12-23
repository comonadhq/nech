import type { ReactNode } from "react";

export function DirectoryRow({
  sign,
  title,
  detail,
  children,
  testId,
}: {
  readonly sign: ReactNode;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly children?: ReactNode;
  readonly testId?: string;
}) {
  return (
    <li data-testid={testId} className="docs-row">
      {sign}
      {title}
      <div className="docs-row-detail">
        <p>{detail}</p>
        {children}
      </div>
    </li>
  );
}
