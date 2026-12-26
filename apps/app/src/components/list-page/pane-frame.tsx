"use client";

import {
  CompactButton,
  SidePane,
  StateMark,
  type StateMarkState,
} from "@nech/ui";
import { ChevronLeft, MessageSquare, X } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { closeWithOnePress } from "./late-clicks";

export function PaneFrame({
  kind,
  mark,
  state,
  title,
  headingRef,
  chatHref,
  more,
  facts,
  foot,
  onClose,
  children,
}: {
  readonly kind: string;
  readonly mark: StateMarkState | React.ReactElement;
  readonly state?: string | undefined;
  readonly title: string;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly chatHref: string | null;
  readonly more?: React.ReactNode;
  readonly facts?: React.ReactNode;
  readonly foot?: React.ReactNode;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <SidePane
      kind={kind}
      mark={typeof mark === "string" ? <StateMark state={mark} /> : mark}
      state={state}
      title={title}
      titleRef={headingRef}
      facts={facts}
      foot={foot}
      back={
        <CompactButton
          variant="ghost"
          onClick={(event) => closeWithOnePress(event, onClose)}
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          Back
        </CompactButton>
      }
      actions={
        <>
          {chatHref === null ? null : (
            <CompactButton
              variant="ghost"
              render={<Link href={chatHref} prefetch={false} />}
            >
              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="@max-[40rem]/page:sr-only">Open in chat</span>
            </CompactButton>
          )}
          {more}
        </>
      }
      close={
        <CompactButton
          variant="ghost"
          size="bar-icon"
          aria-label="Close"
          onClick={(event) => closeWithOnePress(event, onClose)}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </CompactButton>
      }
    >
      {children}
    </SidePane>
  );
}
