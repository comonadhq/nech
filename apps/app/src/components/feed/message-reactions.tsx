"use client";
import {
  Alert,
  AlertDescription,
  CompactButton,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverClose,
} from "@nech/ui";
import { SmilePlus } from "lucide-react";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { GUEST_CONTACT_HEADER } from "../../lib/guest-session-model";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";

type Target =
  | {
      readonly kind: "workspace";
      readonly workspaceSlug: string;
      readonly workspaceId: string;
    }
  | { readonly kind: "guest"; readonly contactId: string };
const quick = ["👍", "👀", "✅", "❤️", "🎉"];

export function MessageReactions({
  message,
  canSend,
  target,
  children,
  onMutated,
}: {
  readonly message: Extract<
    WebConversationMessage,
    { status: "live" | "redacted" }
  >;
  readonly canSend: boolean;
  readonly target: Target;
  readonly children?: React.ReactNode;
  readonly onMutated: () => void | Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const reactions = message.reactions ?? [];
  if (!children && !canSend && reactions.length === 0) return null;
  async function toggle(reaction: string) {
    if (busy || !canSend) return;
    const existing = reactions.find((item) => item.reaction === reaction);
    if (existing?.reactedByMe && existing.count === 1)
      trigger.current?.focus({ preventScroll: true });
    setBusy(true);
    setError(null);
    try {
      const request = {
        method: existing?.reactedByMe ? "DELETE" : "POST",
        headers: {
          "content-type": "application/json",
          ...(target.kind === "guest"
            ? { [GUEST_CONTACT_HEADER]: target.contactId }
            : { [EXPECTED_WORKSPACE_ID_HEADER]: target.workspaceId }),
        },
        body: JSON.stringify({ messageId: message.id, reaction }),
        signal: AbortSignal.timeout(15000),
      };
      const result =
        target.kind === "guest"
          ? await fetch("/api/guest/messages/reactions", request)
          : await fetchWorkspaceApi(
              `/api/workspaces/${encodeURIComponent(target.workspaceSlug)}/messages/reactions`,
              request,
            );
      if (!result.ok) {
        setError(
          result.status === 409
            ? "You can use 20 reactions on a message. Remove one first."
            : "Nech could not save your reaction. Try again.",
        );
        return;
      }
      await onMutated();
    } catch {
      setError(
        "Nech could not check your reaction. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
        {reactions.map(({ reaction, count, reactedByMe }) => (
          <CompactButton
            key={reaction}
            type="button"
            variant="secondary"
            className="min-w-0 max-w-full rounded-full tabular-nums aria-pressed:border-accent aria-pressed:bg-accent-subtle aria-pressed:text-accent max-md:min-h-11 max-md:min-w-11"
            aria-pressed={reactedByMe}
            aria-disabled={busy || !canSend}
            onClick={() => void toggle(reaction)}
          >
            <bdi className="truncate">{reaction}</bdi> {count}
          </CompactButton>
        ))}
        {canSend ? (
          <Popover>
            <PopoverTrigger
              render={
                <CompactButton
                  ref={trigger}
                  type="button"
                  size="bar-icon"
                  variant="ghost"
                  aria-label="React"
                  className="rounded-full text-ink-muted max-md:min-h-11 max-md:min-w-11"
                >
                  <SmilePlus aria-hidden="true" className="size-4" />
                </CompactButton>
              }
            />
            <PopoverContent className="w-auto rounded-2xl p-1">
              <PopoverTitle className="sr-only">
                React to this message
              </PopoverTitle>
              <div className="flex gap-1">
                {quick.map((reaction) => (
                  <PopoverClose
                    key={reaction}
                    className="size-11 justify-center rounded-full border-transparent p-0 text-xl aria-pressed:bg-accent-subtle"
                    aria-pressed={reactions.some(
                      (item) => item.reaction === reaction && item.reactedByMe,
                    )}
                    onClick={() => void toggle(reaction)}
                  >
                    {reaction}
                  </PopoverClose>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
        {children}
      </div>
      {error ? (
        <Alert tone="danger">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
