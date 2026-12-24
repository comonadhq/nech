"use client";

import { CopyCodeBlock, type CopyCodeBlockProps } from "@nech/ui";

export type CopyCodeProps = Omit<CopyCodeBlockProps, "className">;

export function CopyCode(props: CopyCodeProps) {
  return (
    <CopyCodeBlock
      {...props}
      className="marketing-bakelite docs-code max-w-(--page-wide) rounded-2xl border-0 [&>div]:px-4 [&_pre]:p-4 [&_pre]:text-[0.8125rem]"
    />
  );
}
