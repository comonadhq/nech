import { CopyCodeBlock, type CopyCodeBlockProps } from "@nech/ui";

export function DocsCode(props: Omit<CopyCodeBlockProps, "className">) {
  return (
    <CopyCodeBlock
      {...props}
      className="marketing-bakelite docs-code rounded-2xl border-0 [&>div]:px-4 [&_pre]:p-4 [&_pre]:text-[0.8125rem]"
    />
  );
}
