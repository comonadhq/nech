"use client";

import type { ConversationMessageDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  CompactButton,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@nech/ui";
import { Tag, X } from "lucide-react";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

type Labels = ConversationMessageDto["labels"];

export function ThreadLabels({
  labels,
  canSend,
  workspaceSlug,
  workspaceId,
  messageId,
  onFilter,
  onMutated,
}: {
  readonly labels: Labels;
  readonly canSend: boolean;
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly messageId: string;
  readonly onFilter: ((label: string) => void) | undefined;
  readonly onMutated: () => Promise<void>;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [original, setOriginal] = React.useState<Labels>([]);
  const [name, setName] = React.useState("");
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);

  async function save(key: string, next?: string) {
    if (busy || !canSend) return;
    const expectedValue = original.find((item) => item.key === key)?.value;
    if (
      next !== undefined &&
      expectedValue === undefined &&
      original.length >= 20
    ) {
      setError("A thread can have 20 labels. Remove one first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetchWorkspaceApi(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages/labels`,
        {
          method: next === undefined ? "DELETE" : "PUT",
          headers: {
            "content-type": "application/json",
            [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
          },
          body: JSON.stringify({ messageId, key, value: next, expectedValue }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) {
        if (response.status === 409) {
          setError(
            "The labels changed. Close and reopen the editor to see them.",
          );
          await onMutated();
        } else if (response.status === 400)
          setError(
            "Use up to 32 lowercase letters or numbers for the name. Enter a value of up to 64 characters.",
          );
        else setError("Nech could not save the label. Try again.");
        return;
      }
      setOpen(false);
      await onMutated();
    } catch {
      setError(
        "Nech could not check the label. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {labels.map((item) => (
        <CompactButton
          key={item.key}
          type="button"
          variant="secondary"
          className="max-w-full min-w-0 rounded-full max-md:min-h-11"
          onClick={() => onFilter?.(item.key + "=" + item.value)}
        >
          <bdi className="truncate">
            {item.key}: {item.value}
          </bdi>
        </CompactButton>
      ))}
      {canSend ? (
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (busy) return;
            setOpen(next);
            if (next) {
              setOriginal(labels);
              setError("");
              setName("");
              setValue("");
            }
          }}
        >
          <PopoverTrigger
            render={
              <CompactButton
                type="button"
                size="bar-icon"
                variant="ghost"
                aria-label="Label"
                className="rounded-full text-ink-muted max-md:min-h-11 max-md:min-w-11"
              >
                <Tag aria-hidden="true" className="size-4" />
              </CompactButton>
            }
          />
          <PopoverContent className="w-72 max-w-[calc(100vw-2rem)] space-y-3">
            <PopoverTitle>Thread labels</PopoverTitle>
            {original.length > 0 ? (
              <div className="max-h-36 overflow-y-auto">
                {original.map((item) => (
                  <div key={item.key} className="flex items-center gap-1">
                    <CompactButton
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      className="min-w-0 flex-1 justify-start max-md:min-h-11"
                      aria-label={`Edit ${item.key}: ${item.value}`}
                      onClick={() => {
                        setName(item.key);
                        setValue(item.value);
                        input.current?.focus();
                      }}
                    >
                      <bdi className="truncate">
                        {item.key}: {item.value}
                      </bdi>
                    </CompactButton>
                    <CompactButton
                      type="button"
                      variant="ghost"
                      size="bar-icon"
                      className="max-md:min-h-11 max-md:min-w-11"
                      aria-label={"Remove " + item.key}
                      disabled={busy}
                      onClick={() => void save(item.key)}
                    >
                      <X aria-hidden="true" className="size-4" />
                    </CompactButton>
                  </div>
                ))}
              </div>
            ) : null}
            <form
              method="post"
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save(name.trim(), value.trim());
              }}
            >
              <Label htmlFor={id + "-name"}>Label name</Label>
              <Input
                id={id + "-name"}
                autoCapitalize="none"
                placeholder="invoice"
                value={name}
                required
                maxLength={32}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
              <Label htmlFor={id + "-value"}>Value</Label>
              <Input
                id={id + "-value"}
                ref={input}
                placeholder="pending"
                value={value}
                required
                disabled={busy}
                onChange={(e) => setValue(e.target.value)}
              />
              {error ? (
                <Alert tone="danger">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <div className="mt-1 flex justify-end gap-2">
                <CompactButton
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </CompactButton>
                <CompactButton
                  type="submit"
                  disabled={busy || !name.trim() || !value.trim()}
                >
                  Save label
                </CompactButton>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  );
}
