"use client";

import {
  WAITLIST_CONFIRM_ACTION,
  WAITLIST_LINK_HOURS,
  type AgentPresetSlug,
  type WaitlistConfirmReply,
} from "@nech/contracts";
import { Button } from "@nech/ui";
import { BookOpen } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { confirmWaitlist, isWaitlistOpen } from "../../lib/waitlist-client";
import { ProductLogo } from "../product-logo";

export interface GuideLink {
  readonly slug: AgentPresetSlug;
  readonly name: string;
  readonly href: string;
}

export type ConfirmState =
  { readonly status: "ready" | "sending" } | WaitlistConfirmReply;

const RETRY_TEXT = {
  rate_limited: "Too many tries came from your network. Try again in an hour.",
  not_open: "The waiting list is not open now. We did not change anything.",
  unavailable: "We could not finish this step. Press the button again.",
} as const;

function focusOnMount(heading: HTMLElement | null): void {
  heading?.focus();
}

function ResultHeading({ children }: { readonly children: string }) {
  return (
    <h1 ref={focusOnMount} tabIndex={-1} className="mk-display-hero">
      {children}
    </h1>
  );
}

function Confirmed({ guides }: { readonly guides: readonly GuideLink[] }) {
  return (
    <>
      <ResultHeading>You are on the list.</ResultHeading>
      <p className="max-w-[28.75em] text-xl/snug text-ink-muted">
        Your invitation comes to this address. While you wait, you can read how
        to connect your agents.
      </p>
      <ul className="max-w-md border-t border-ink">
        {guides.map(({ slug, name, href }) => (
          <li key={slug} className="border-b border-ink">
            <a
              href={href}
              className="flex items-center gap-3 py-3 font-medium hover:underline"
            >
              <ProductLogo name={slug} className="size-5" />
              {`Set up ${name}`}
            </a>
          </li>
        ))}
        <li className="border-b border-ink">
          <a
            href="/docs/agents"
            className="flex items-center gap-3 py-3 font-medium hover:underline"
          >
            <BookOpen aria-hidden="true" className="size-5" />
            See all setup guides
          </a>
        </li>
      </ul>
    </>
  );
}

function Expired({ isOpen }: { readonly isOpen: boolean }) {
  if (!isOpen)
    return (
      <>
        <ResultHeading>This link does not work any more.</ResultHeading>
        <p className="max-w-[28.75em] text-xl/snug text-ink-muted">
          The waiting list is not open now.
        </p>
      </>
    );
  return (
    <>
      <ResultHeading>This link does not work any more.</ResultHeading>
      <p className="max-w-[28.75em] text-xl/snug text-ink-muted">
        {`A link works for ${WAITLIST_LINK_HOURS} hours. One address gets one email in 24 hours. Open the full link from that email, or join again after 24 hours.`}
      </p>
      <p>
        <a href="/#join" className="font-medium underline underline-offset-4">
          Join the waiting list
        </a>
      </p>
    </>
  );
}

function AskToConfirm({
  state,
  onConfirm,
}: {
  readonly state: ConfirmState;
  readonly onConfirm: () => void;
}) {
  const failure =
    state.status === "rate_limited" ||
    state.status === "not_open" ||
    state.status === "unavailable"
      ? RETRY_TEXT[state.status]
      : null;
  return (
    <>
      <h1 className="mk-display-hero">Confirm your address.</h1>
      <p className="max-w-[28.75em] text-xl/snug text-ink-muted">
        Press the button to join the waiting list. You get news about Nech from
        Comonad Limited and your invitation to sign up.
      </p>
      <div className="grid justify-items-start gap-3">
        <Button
          type="button"
          disabled={state.status === "sending"}
          focusableWhenDisabled
          onClick={onConfirm}
          className="h-12 rounded-[0.6875rem] px-6 text-base font-semibold shadow-none aria-disabled:opacity-75"
        >
          {state.status === "sending" ? "Confirming" : WAITLIST_CONFIRM_ACTION}
        </Button>
        {failure === null ? null : (
          <p
            ref={focusOnMount}
            tabIndex={-1}
            className="text-sm font-medium text-danger"
          >
            {failure}
          </p>
        )}
      </div>
    </>
  );
}

export function WaitlistConfirmView({
  state,
  isOpen,
  guides,
  onConfirm,
}: {
  readonly state: ConfirmState;
  readonly isOpen: boolean;
  readonly guides: readonly GuideLink[];
  readonly onConfirm: () => void;
}) {
  switch (state.status) {
    case "confirmed": {
      const { agents } = state;
      return (
        <Confirmed
          guides={guides.filter(({ slug }) => agents.includes(slug))}
        />
      );
    }
    case "link_expired":
    case "invalid_request":
      return <Expired isOpen={isOpen} />;
    case "ready":
    case "sending":
    case "rate_limited":
    case "not_open":
    case "unavailable":
      return <AskToConfirm state={state} onConfirm={onConfirm} />;
    default: {
      const unknownState: never = state;
      return unknownState;
    }
  }
}

export function WaitlistConfirm({
  guides,
}: {
  readonly guides: readonly GuideLink[];
}) {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<ConfirmState>(
    token ? { status: "ready" } : { status: "link_expired" },
  );

  async function confirm(): Promise<void> {
    if (!token || state.status === "sending") return;
    setState({ status: "sending" });
    setState(await confirmWaitlist(token));
  }

  return (
    <WaitlistConfirmView
      state={state}
      isOpen={isWaitlistOpen(process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN)}
      guides={guides}
      onConfirm={() => void confirm()}
    />
  );
}
