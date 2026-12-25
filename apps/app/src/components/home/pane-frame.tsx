"use client";

import { Button, SidePane, StateMark, type StateMarkState } from "@nech/ui";
import { ChevronLeft, MessageSquare, X } from "lucide-react";
import Link from "next/link";
import type * as React from "react";

export function PaneFrame({
  kind,
  mark,
  state,
  title,
  headingRef,
  chatHref,
  facts,
  foot,
  onClose,
  children,
}: {
  readonly kind: string;
  readonly mark: StateMarkState;
  readonly state?: string | undefined;
  readonly title: string;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly chatHref: string | null;
  readonly facts?: React.ReactNode;
  readonly foot?: React.ReactNode;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <SidePane
      kind={kind}
      mark={<StateMark state={mark} />}
      state={state}
      title={title}
      titleRef={headingRef}
      facts={facts}
      foot={foot}
      back={
        <Button variant="ghost" size="bar" onClick={onClose}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          Back
        </Button>
      }
      actions={
        chatHref === null ? null : (
          <Button
            variant="ghost"
            size="bar"
            render={<Link href={chatHref} prefetch={false} />}
          >
            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="@max-[40rem]/page:sr-only">Open in chat</span>
          </Button>
        )
      }
      close={
        <Button
          variant="ghost"
          size="bar-icon"
          aria-label="Close"
          onClick={onClose}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
      }
    >
      {children}
    </SidePane>
  );
}
