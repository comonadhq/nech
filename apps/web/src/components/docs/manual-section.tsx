import type { ReactNode } from "react";

export function ManualSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid gap-x-12 gap-y-4 border-t border-edge py-8 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:py-10">
      <h2 className="m-0">{title}</h2>
      <div className="flex min-w-0 flex-col gap-4 [&_p]:mb-0">{children}</div>
    </section>
  );
}
