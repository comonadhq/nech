"use client";

import {
  Button,
  buttonVariants,
  cn,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nech/ui";
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  MessageSquareQuote,
} from "lucide-react";
import { pagePrompt } from "../lib/public-page/page-prompt";
import type { CopyPage, PageActionsProps } from "./page-actions-control";
import { ProductLogo } from "./product-logo";

const BUTTON_CLASS =
  "h-11 rounded-none border border-edge-strong text-[0.9375rem] text-ink md:h-10";
const ITEM_CLASS =
  "min-h-11 justify-start gap-3 rounded-lg px-3 text-[0.9375rem] no-underline not-hover:not-focus-visible:data-highlighted:bg-transparent lg:min-h-10 forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:outline-solid";

const ASSISTANTS = [
  { name: "chatgpt", label: "Open in ChatGPT" },
  { name: "claude", label: "Open in Claude" },
] as const;

export function PageActionsButtons({
  markdown,
  assistants,
  copy,
}: PageActionsProps & { readonly copy: CopyPage }) {
  return (
    <div className="flex">
      <form action={markdown} className="flex-1">
        <Button
          data-copy
          type="submit"
          variant="ghost"
          className={cn(
            BUTTON_CLASS,
            "grid w-full rounded-l-[0.6875rem] group-data-[answer=reading]/copy:cursor-progress group-data-[answer=reading]/copy:bg-surface-hover group-data-[answer=reading]/copy:opacity-75 md:w-48",
          )}
        >
          <span className="page-copy-label">
            <Copy aria-hidden="true" className="size-4 shrink-0" />
            Copy as Markdown
          </span>
          <span className="page-copy-label" data-for="reading">
            <Copy aria-hidden="true" className="size-4 shrink-0" />
            Copying
          </span>
          <span className="page-copy-label" data-for="copied">
            <Check aria-hidden="true" className="size-4 shrink-0" />
            Copied
          </span>
        </Button>
      </form>
      <Menu presentation="popover">
        <MenuTrigger
          aria-label="More ways to use this page"
          className={cn(
            buttonVariants({ variant: "ghost" }),
            BUTTON_CLASS,
            "-ml-px w-11 rounded-r-[0.6875rem] p-0 group-data-[answer=opening]/copy:cursor-progress group-data-[answer=opening]/copy:bg-surface-hover group-data-[answer=opening]/copy:opacity-75 md:w-10",
          )}
        >
          <ChevronDown aria-hidden="true" className="size-5" />
        </MenuTrigger>
        <MenuContent
          align="end"
          sideOffset={6}
          className="max-h-(--available-height) w-76 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl p-1.5"
        >
          <MenuItem
            label="Copy as prompt"
            className={cn(ITEM_CLASS, "items-start py-2.5")}
            onSelect={() => {
              void copy(pagePrompt);
            }}
          >
            <MessageSquareQuote
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <span className="grid gap-0.5">
              Copy as prompt{" "}
              <span className="text-[0.8125rem] text-ink-muted">
                A task for your agent about this page
              </span>
            </span>
          </MenuItem>
          <MenuItem className={ITEM_CLASS} render={<a href={markdown} />}>
            <FileText aria-hidden="true" className="size-4 shrink-0" />
            View as Markdown
          </MenuItem>
          {assistants === null ? null : (
            <>
              <MenuSeparator className="mx-3" />
              {ASSISTANTS.map(({ name, label }) => (
                <MenuItem
                  key={name}
                  className={ITEM_CLASS}
                  render={
                    <a
                      href={assistants[name]}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <ProductLogo name={name} className="size-4" />
                  {label}
                  <span className="sr-only"> (new tab)</span>
                  <ExternalLink
                    aria-hidden="true"
                    className="ml-auto size-3.5 text-ink-muted"
                  />
                </MenuItem>
              ))}
            </>
          )}
        </MenuContent>
      </Menu>
    </div>
  );
}
