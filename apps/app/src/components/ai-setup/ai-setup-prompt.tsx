"use client";

import { Button } from "@nech/ui";
import { Copy } from "lucide-react";
import * as React from "react";

const COPY_TEXT = {
  idle: "",
  copied: "The prompt is on the clipboard.",
  failed: "Copy did not work. Select the text and copy it.",
} as const;

export interface AiSetupPromptProps {
  readonly prompt: string;
}

export function AiSetupPrompt({
  prompt,
}: AiSetupPromptProps): React.JSX.Element {
  const [status, setStatus] = React.useState<keyof typeof COPY_TEXT>("idle");

  async function copyPrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3">
      <p
        data-testid="ai-setup-prompt"
        className="select-text font-mono text-sm leading-relaxed wrap-anywhere text-ink"
      >
        {prompt}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="primary"
          data-testid="ai-setup-copy-prompt"
          onClick={() => void copyPrompt()}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          <span>Copy prompt</span>
        </Button>
        <span aria-live="polite" className="text-xs text-ink-muted">
          {COPY_TEXT[status]}
        </span>
      </div>
    </div>
  );
}
