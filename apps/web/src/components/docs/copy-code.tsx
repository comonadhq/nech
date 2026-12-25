"use client";

import { CopyCodeBlock, type CopyCodeBlockProps } from "@nech/ui";

const HEAD_CLASS =
  "[&>div:first-child]:grid [&>div:first-child]:grid-cols-[minmax(0,1fr)_auto] [&>div:first-child]:items-start [&>div:first-child>div]:min-h-8 [&>div:first-child>div]:content-center [&>div:first-child>div>:first-child]:[word-break:break-word]";

export type CopyCodeProps = Omit<CopyCodeBlockProps, "className">;

export function CopyCode(props: CopyCodeProps) {
  return (
    <CopyCodeBlock
      {...props}
      className={`marketing-bakelite docs-code max-w-(--page-wide) rounded-2xl border-0 [&>div]:px-4 [&_pre]:p-4 [&_pre]:text-[0.8125rem] ${HEAD_CLASS}`}
    />
  );
}
