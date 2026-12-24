"use client";
import * as React from "react";
import { Check, Copy } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@nech/ui";
import {
  enqueueEphemeralSecret,
  dismissCurrentEphemeralSecret,
  type EphemeralSecretModalState,
} from "../lib/connections-model";

export function useCopyOnce() {
  const [ephemeralSecretQueue, setEphemeralSecretQueue] = React.useState<
    readonly EphemeralSecretModalState[]
  >([]);
  const enqueueEphemeralSecretItem = React.useCallback(
    (item: EphemeralSecretModalState): void => {
      setEphemeralSecretQueue((prev) => enqueueEphemeralSecret(prev, item));
    },
    [],
  );

  const dismiss = React.useCallback(
    () => setEphemeralSecretQueue(dismissCurrentEphemeralSecret),
    [],
  );
  return {
    enqueue: enqueueEphemeralSecretItem,
    dialog: (
      <CopyOnceDialog
        ephemeralSecretQueue={ephemeralSecretQueue}
        onDismiss={dismiss}
      />
    ),
  };
}

export function CopyOnceDialog({
  ephemeralSecretQueue,
  onDismiss,
}: {
  readonly ephemeralSecretQueue: readonly EphemeralSecretModalState[];
  readonly onDismiss: () => void;
}) {
  const ephemeralSecret = ephemeralSecretQueue[0] ?? null;
  const currentSecretValueRef = React.useRef<string | null>(null);
  currentSecretValueRef.current = ephemeralSecret?.value ?? null;
  const [copyFeedback, setCopyFeedback] = React.useState<{
    readonly tone: "success" | "danger";
    readonly message: string;
  } | null>(null);

  const dismissCurrentSecret = React.useCallback((): void => {
    onDismiss();
    setCopyFeedback(null);
  }, [onDismiss]);

  React.useEffect(() => {
    setCopyFeedback(null);
  }, [ephemeralSecret]);

  async function handleCopyEphemeralSecret(): Promise<void> {
    if (ephemeralSecret === null) return;
    const secretValue = ephemeralSecret.value;
    try {
      await navigator.clipboard.writeText(secretValue);
      if (currentSecretValueRef.current === secretValue) {
        setCopyFeedback({
          tone: "success",
          message: "Copied to clipboard.",
        });
      }
    } catch {
      if (currentSecretValueRef.current === secretValue) {
        setCopyFeedback({
          tone: "danger",
          message:
            "Clipboard copy failed. Copy the secret manually before closing this dialog.",
        });
      }
    }
  }

  return (
    <Dialog
      open={ephemeralSecret !== null}
      onOpenChange={(open) => {
        if (!open) {
          dismissCurrentSecret();
        }
      }}
    >
      <DialogBackdrop />
      <DialogContent data-testid="copy-once-secret-dialog">
        <DialogTitle>{ephemeralSecret?.title ?? "Secret"}</DialogTitle>
        <DialogDescription>
          {ephemeralSecret?.description ?? ""}
        </DialogDescription>
        {ephemeralSecret !== null ? (
          <div className="mt-4 space-y-3">
            {ephemeralSecretQueue.length > 1 ? (
              <p className="text-xs font-medium text-ink-muted">
                1 of {ephemeralSecretQueue.length} secrets ready to copy
              </p>
            ) : null}
            <div className="rounded-lg border border-edge bg-surface-subtle p-3">
              <p
                data-testid="copy-once-secret-value"
                className="whitespace-pre-wrap break-words wrap-anywhere font-mono text-xs text-ink"
              >
                {ephemeralSecret.value}
              </p>
              {ephemeralSecret.hint !== undefined ? (
                <p className="mt-1 text-xs text-ink-muted">
                  {ephemeralSecret.hint}
                </p>
              ) : null}
            </div>

            {copyFeedback !== null ? (
              <Alert
                tone={copyFeedback.tone}
                data-testid="copy-secret-feedback"
              >
                <AlertDescription>{copyFeedback.message}</AlertDescription>
              </Alert>
            ) : null}

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void handleCopyEphemeralSecret()}
              >
                {copyFeedback?.tone === "success" ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Copy secret</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={dismissCurrentSecret}
              >
                <span>Done</span>
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
