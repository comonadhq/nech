"use client";

import { WAITLIST_LINK_HOURS, type WaitlistSignupReply } from "@nech/contracts";
import {
  Button,
  cn,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
} from "@nech/ui";
import { CircleCheck, Mail, MailCheck } from "lucide-react";
import { useReducer, useSyncExternalStore, type FormEvent } from "react";
import { submitWaitlist } from "../../lib/waitlist-client";
import { pickedAgents, useAgentPicks, type AgentPick } from "./agent-picks";

export type WaitlistFormStatus =
  "idle" | "sending" | WaitlistSignupReply["status"];

export type WaitlistFormEvent =
  | { readonly kind: "edit" }
  | { readonly kind: "send" }
  | { readonly kind: "reply"; readonly reply: WaitlistSignupReply };

export type WaitlistFormTone = "light" | "cobalt";

const FAILURE_TEXT = {
  invalid_email: "That address does not look right. Check it and send again.",
  rate_limited:
    "Too many sign-ups came from your network. Try again in an hour.",
  not_open: "The waiting list is not open yet. We did not add your address.",
  unavailable: "We could not finish your sign-up. Try again later.",
} as const satisfies Record<
  Exclude<WaitlistSignupReply["status"], "joined" | "check_email">,
  string
>;

const NAME_LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

export function nextFormStatus(
  status: WaitlistFormStatus,
  event: WaitlistFormEvent,
): WaitlistFormStatus {
  switch (event.kind) {
    case "edit":
      return status === "sending" ? "sending" : "idle";
    case "send":
      return "sending";
    case "reply":
      return event.reply.status;
    default: {
      const unknownEvent: never = event;
      return unknownEvent;
    }
  }
}

function failureText(status: WaitlistFormStatus): string | null {
  switch (status) {
    case "idle":
    case "sending":
    case "joined":
    case "check_email":
      return null;
    default:
      return FAILURE_TEXT[status];
  }
}

const neverChanges = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
}

function focusOnMount(message: HTMLElement | null): void {
  message?.focus();
}

function FailureMessage({ status }: { readonly status: WaitlistFormStatus }) {
  const text = failureText(status);
  if (text === null) return null;
  return status === "invalid_email" ? (
    <FieldError ref={focusOnMount} tabIndex={-1} className="text-sm">
      {text}
    </FieldError>
  ) : (
    <p
      ref={focusOnMount}
      tabIndex={-1}
      className="text-sm font-medium text-danger"
    >
      {text}
    </p>
  );
}

const ALL_GUIDES = {
  href: "/docs/agents",
  label: "Set up your agents while you wait",
} as const;

function JoinedMessage({ picks }: { readonly picks: readonly AgentPick[] }) {
  const guides = picks.map(({ slug, name }) => ({
    href: `/docs/agents/${slug}`,
    label: `Set up ${name}`,
  }));
  return (
    <div className="grid gap-2">
      <p
        ref={focusOnMount}
        tabIndex={-1}
        className="flex items-center gap-2.5 text-2xl font-semibold text-ink"
      >
        <CircleCheck aria-hidden="true" className="size-7 shrink-0" />
        You are on the list.
      </p>
      <p className="text-ink-muted">
        {`Your invitation comes to this address. If you were on the list already, your details stay the same. If you unsubscribed before, first press the link in our email. One address gets one email in ${WAITLIST_LINK_HOURS} hours.`}
      </p>
      <p className="flex flex-wrap gap-x-5 gap-y-1">
        {(guides.length === 0 ? [ALL_GUIDES] : guides).map(
          ({ href, label }) => (
            <a
              key={href}
              href={href}
              className="font-medium text-ink underline underline-offset-4"
            >
              {label}
            </a>
          ),
        )}
      </p>
    </div>
  );
}

function CheckEmailMessage() {
  return (
    <div className="grid gap-2">
      <p
        ref={focusOnMount}
        tabIndex={-1}
        className="flex items-center gap-2.5 text-2xl font-semibold text-ink"
      >
        <MailCheck aria-hidden="true" className="size-7 shrink-0" />
        Check your inbox to confirm.
      </p>
      <p className="text-ink-muted">
        {`The link in the email works for ${WAITLIST_LINK_HOURS} hours. One address gets one email in 24 hours, so look in your spam folder too.`}
      </p>
    </div>
  );
}

function TrapField() {
  return (
    <div aria-hidden="true" className="sr-only">
      <Input name="website" type="text" tabIndex={-1} autoComplete="off" />
    </div>
  );
}

function EmailBox({
  tone,
  isReady,
  isSending,
  onEdit,
}: {
  readonly tone: WaitlistFormTone;
  readonly isReady: boolean;
  readonly isSending: boolean;
  readonly onEdit: () => void;
}) {
  return (
    <div
      className={cn(
        "marketing flex flex-wrap gap-1.5 rounded-2xl border-[1.5px] p-1.5",
        tone === "cobalt" ? "border-canvas" : "border-ink",
      )}
    >
      <div className="flex min-w-0 flex-[1_0_100%] items-center sm:flex-[1_1_0%]">
        <Mail
          aria-hidden="true"
          className="ml-3 size-5 shrink-0 text-ink-muted"
        />
        <Input
          type="email"
          name="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          onValueChange={onEdit}
          className="h-12 w-auto min-w-0 flex-1 border-0 bg-transparent px-2.5 text-base focus-visible:-outline-offset-2"
        />
      </div>
      <Button
        type="submit"
        disabled={!isReady || isSending}
        focusableWhenDisabled={isReady}
        className={cn(
          "h-12 flex-1 rounded-[0.6875rem] px-5 text-base font-semibold shadow-none disabled:opacity-100 sm:flex-none noscript:disabled:opacity-50",
          isSending && "opacity-75",
          tone === "cobalt" && "bg-ink text-canvas hover:bg-ink-secondary",
        )}
      >
        {isSending ? "Sending" : "Join the waiting list"}
      </Button>
    </div>
  );
}

function NoScriptNote() {
  return (
    <noscript>
      <p className="text-sm font-medium text-ink">
        This form needs JavaScript.{" "}
        <a href="/docs" className="underline underline-offset-2">
          Read the docs
        </a>
      </p>
    </noscript>
  );
}

function Purpose() {
  return (
    <FieldDescription className="text-sm/normal">
      You get news about Nech from Comonad Limited and your invitation to sign
      up. Unsubscribe any time.{" "}
      <a href="/privacy" className="underline underline-offset-2">
        Privacy notice
      </a>
    </FieldDescription>
  );
}

function PickedAgentsLine({ names }: { readonly names: readonly string[] }) {
  return (
    <p className="min-h-10 text-sm font-medium text-ink sm:min-h-5">
      {names.length === 0
        ? null
        : `Sent with your address: ${NAME_LIST.format(names)}.`}
    </p>
  );
}

export function WaitlistFormView({
  status,
  isReady,
  picks,
  tone,
  onEdit,
  onSubmit,
}: {
  readonly status: WaitlistFormStatus;
  readonly isReady: boolean;
  readonly picks: readonly AgentPick[];
  readonly tone: WaitlistFormTone;
  readonly onEdit: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  if (status === "joined") return <JoinedMessage picks={picks} />;
  if (status === "check_email") return <CheckEmailMessage />;
  return (
    <form method="post" onSubmit={onSubmit} className="relative">
      <Field
        {...(status === "invalid_email" ? { invalid: true } : {})}
        className="gap-3"
      >
        <FieldLabel className="sr-only">Email address</FieldLabel>
        <EmailBox
          tone={tone}
          isReady={isReady}
          isSending={status === "sending"}
          onEdit={onEdit}
        />
        <NoScriptNote />
        <FailureMessage status={status} />
        <Purpose />
        <PickedAgentsLine names={picks.map(({ name }) => name)} />
      </Field>
      <TrapField />
    </form>
  );
}

function textField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function WaitlistForm({ tone }: { readonly tone: WaitlistFormTone }) {
  const { choices } = useAgentPicks();
  const [status, dispatch] = useReducer(nextFormStatus, "idle");
  const isReady = useIsHydrated();
  const picks = pickedAgents(choices);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (status === "sending") return;
    const form = new FormData(event.currentTarget);
    dispatch({ kind: "send" });
    const reply = await submitWaitlist({
      email: textField(form, "email"),
      agents: picks.map(({ slug }) => slug),
      website: textField(form, "website"),
    });
    dispatch({ kind: "reply", reply });
  }

  return (
    <WaitlistFormView
      status={status}
      isReady={isReady}
      picks={picks}
      tone={tone}
      onEdit={() => dispatch({ kind: "edit" })}
      onSubmit={(event) => void submit(event)}
    />
  );
}
