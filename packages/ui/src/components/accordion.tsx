"use client";

import {
  Accordion as UiAccordion,
  AccordionHeader as UiAccordionHeader,
  AccordionItem as UiAccordionItem,
  AccordionPanel as UiAccordionPanel,
  AccordionTrigger as UiAccordionTrigger,
  createAccordionController,
} from "@ui-sdk/react/accordion";
import type * as React from "react";
import { cn } from "../lib/cn";

export { createAccordionController, UiAccordionHeader as AccordionHeader };

type UiAccordionProps<A extends string = string> = React.ComponentProps<
  typeof UiAccordion<A>
>;
export interface AccordionProps<A extends string = string> extends Omit<
  UiAccordionProps<A>,
  "className"
> {
  readonly className?: string | undefined;
}

export function Accordion<A extends string = string>({
  className,
  ...props
}: AccordionProps<A>): React.JSX.Element | null {
  return (
    <UiAccordion
      className={cn("flex flex-col divide-y divide-edge", className)}
      {...props}
    />
  );
}

type UiAccordionItemProps<A extends string = string> = React.ComponentProps<
  typeof UiAccordionItem<A>
>;
export type AccordionItemProps<A extends string = string> = Omit<
  UiAccordionItemProps<A>,
  "className"
> & {
  readonly className?: string | undefined;
};

export function AccordionItem<A extends string = string>({
  className,
  ...props
}: AccordionItemProps<A>): React.JSX.Element | null {
  return <UiAccordionItem className={cn("py-2", className)} {...props} />;
}

type UiAccordionTriggerProps = React.ComponentProps<typeof UiAccordionTrigger>;
export interface AccordionTriggerProps extends Omit<
  UiAccordionTriggerProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AccordionTrigger({
  className,
  ...props
}: AccordionTriggerProps): React.JSX.Element | null {
  return (
    <UiAccordionTrigger
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-md py-1.5 text-left text-sm font-medium text-ink transition-colors hover:text-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

type UiAccordionPanelProps = React.ComponentProps<typeof UiAccordionPanel>;
export interface AccordionPanelProps extends Omit<
  UiAccordionPanelProps,
  "className"
> {
  readonly className?: string | undefined;
}

export function AccordionPanel({
  className,
  ...props
}: AccordionPanelProps): React.JSX.Element | null {
  return (
    <UiAccordionPanel
      className={cn("pt-2 pb-1 text-sm text-ink-secondary", className)}
      {...props}
    />
  );
}
