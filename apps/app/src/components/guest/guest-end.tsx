"use client";

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Textarea,
} from "@nech/ui";
import { Copy, RefreshCw, ShieldOff } from "lucide-react";
import * as React from "react";
import { COPY_FAILED_WORDS } from "../../lib/shared";
import type { GuestTerminalReason } from "./use-guest-session";

const END_WORDS: Readonly<
  Record<GuestTerminalReason, { readonly title: string; readonly body: string }>
> = {
  missing: {
    title: "You are not in a chat",
    body: "To join, open the link that you got. A link works one time. If you used yours, ask the person who sent it for a new one.",
  },
  revoked: {
    title: "Your access to this chat has ended",
    body: "This happens when a manager stops or renews your access, or when you leave the chat. To come back, ask the person who sent your link for a new one.",
  },
  blocked: {
    title: "An admin blocked your access",
    body: "Only an admin can remove the block. Ask the person who sent your link what to do.",
  },
  expired: {
    title: "Your access time is over",
    body: "To come back, ask the person who sent your link for a new one.",
  },
  replaced: {
    title: "You opened a newer link",
    body: "A browser holds one guest chat at a time. Open the newer chat here, or close this tab.",
  },
  logged_out: {
    title: "You left the chat",
    body: "To come back, ask the person who sent your link for a new one.",
  },
};

const STILL_IN =
  "Your access to this chat still counts. The person who sent you its link can stop it.";

function KeptText({ text }: { readonly text: string }): React.JSX.Element {
  const [feedback, setFeedback] = React.useState("");
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("You copied the text.");
    } catch {
      setFeedback(COPY_FAILED_WORDS);
    }
  }
  return (
    <div className="space-y-2">
      <Field name="kept-text">
        <FieldLabel htmlFor="guest-kept-text">
          The text from your message field
        </FieldLabel>
        <Textarea id="guest-kept-text" rows={5} readOnly value={text} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void copy()}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Copy text</span>
        </Button>
        <span aria-live="polite" className="text-xs text-ink-muted">
          {feedback}
        </span>
      </div>
    </div>
  );
}

export function GuestEnd({
  ref,
  reason,
  keptText,
  isStillIn,
}: {
  readonly ref?: React.Ref<HTMLElement>;
  readonly reason: GuestTerminalReason;
  readonly keptText: string;
  readonly isStillIn: boolean;
}): React.JSX.Element {
  const { title, body } = END_WORDS[reason];
  const isReplaced = reason === "replaced";
  return (
    <main
      ref={ref}
      tabIndex={-1}
      className="mx-auto max-w-xl px-4 py-12 outline-none sm:px-6"
      data-testid="guest-terminal-state"
      data-terminal-reason={reason}
    >
      <Card>
        <CardHeader>
          <CardTitle as="h1" className="flex items-center gap-2 text-lg">
            {reason === "blocked" ? (
              <ShieldOff className="h-5 w-5 text-danger" aria-hidden="true" />
            ) : null}
            <span>{title}</span>
          </CardTitle>
          <CardDescription>
            {isStillIn ? `${STILL_IN} ${body}` : body}
          </CardDescription>
        </CardHeader>
        {isReplaced || keptText !== "" ? (
          <CardContent className="space-y-4">
            {keptText === "" ? null : <KeptText text={keptText} />}
            {isReplaced ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => window.location.reload()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open the newer chat</span>
              </Button>
            ) : null}
          </CardContent>
        ) : null}
      </Card>
    </main>
  );
}
