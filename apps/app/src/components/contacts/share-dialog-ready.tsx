"use client";

import { Alert, AlertDescription, Button } from "@nech/ui";
import { Copy, Link2 } from "lucide-react";
import * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";
import { buildShareMessage } from "./share-model";

const COPY_FEEDBACK = {
  message: { tone: "success", text: "You copied the message." },
  link: { tone: "success", text: "You copied the link." },
  failed: {
    tone: "danger",
    text: "The browser did not copy the text. Select the text and copy it.",
  },
} as const;

export function ShareDialogReady({
  url,
  inviter,
  endsAt,
  busy,
  onAnother,
}: {
  readonly url: string;
  readonly inviter: string | undefined;
  readonly endsAt: string;
  readonly busy: boolean;
  readonly onAnother: () => void;
}): React.JSX.Element {
  const [feedback, setFeedback] = React.useState<
    keyof typeof COPY_FEEDBACK | null
  >(null);
  const copyRef = React.useRef<HTMLButtonElement | null>(null);
  React.useEffect(() => copyRef.current?.focus(), []);
  const message = buildShareMessage({ url, inviter });
  const linkStart = message.indexOf(url);

  async function copy(kind: "message" | "link"): Promise<void> {
    try {
      await navigator.clipboard.writeText(kind === "message" ? message : url);
      setFeedback(kind);
    } catch {
      setFeedback("failed");
    }
  }

  return (
    <div className="mt-4 space-y-4">
      <p
        data-testid="share-link-message"
        className="rounded-lg border border-edge bg-surface-subtle p-3 text-sm text-ink"
      >
        {message.slice(0, linkStart)}
        <span
          data-testid="share-link-value"
          className="break-all font-mono text-xs"
        >
          {url}
        </span>
        {message.slice(linkStart + url.length)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={copyRef}
          type="button"
          variant="primary"
          data-testid="share-copy-message"
          onClick={() => void copy("message")}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          <span>Copy message</span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          data-testid="share-copy-link"
          onClick={() => void copy("link")}
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
          <span>Copy link</span>
        </Button>
      </div>
      {feedback !== null ? (
        <Alert tone={COPY_FEEDBACK[feedback].tone}>
          <AlertDescription>{COPY_FEEDBACK[feedback].text}</AlertDescription>
        </Alert>
      ) : null}
      <p className="text-sm text-ink-muted">
        The access ends on {formatUtcDateTime(endsAt)} UTC.
      </p>
      <Button type="button" variant="ghost" disabled={busy} onClick={onAnother}>
        Make another link
      </Button>
    </div>
  );
}
