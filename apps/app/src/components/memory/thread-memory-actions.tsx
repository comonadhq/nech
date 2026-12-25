"use client";

import type { ExtractMemoriesResponseDto } from "@nech/contracts";
import {
  Alert,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import * as React from "react";
import { formatSenderName } from "../../lib/sender-person";
import {
  isAmbiguousSubmissionStatus,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { Check, Choice, useWorkspaceChrome } from "../workspace-chrome";
import { CreateMemoryDialog } from "./create-memory-dialog";
import { submitMemoryExtract } from "./memory-api";
import { EMPTY_MEMORY_HEAD } from "./memory-model";

export function ThreadMemoryActions({
  conversationId,
  messages,
  layout = "inline",
}: {
  readonly conversationId: string;
  readonly messages: readonly WebConversationMessage[];
  readonly layout?: "inline" | "header" | undefined;
}): React.JSX.Element | null {
  const { workspaceSlug } = useWorkspaceChrome();
  const live = messages.filter((message) => message.status === "live");
  const [dialog, setDialog] = React.useState<"extract" | "save" | null>(null);
  const [selected, setSelected] = React.useState<readonly string[]>([]);
  const [scope, setScope] = React.useState("conversation");
  const [receipt, setReceipt] =
    React.useState<ExtractMemoriesResponseDto | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState("");
  const pendingKeyRef = React.useRef<PendingSubmissionKey | null>(null);

  const extractMutation = useMutation({
    mutationFn: async () => {
      const payload = { conversationId, scope, messageIds: selected };
      const submission = resolveSubmissionKey(
        pendingKeyRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingKeyRef.current = submission;
      const result = await submitMemoryExtract({
        workspaceSlug,
        payload,
        idempotencyKey: submission.key,
      });
      if (result.ok) {
        pendingKeyRef.current = null;
        return result;
      }
      if (!isAmbiguousSubmissionStatus(result.status)) {
        pendingKeyRef.current = null;
      }
      return result;
    },
    onMutate: () => {
      setErrorMessage("");
    },
    onSuccess: (result) => {
      if (result.ok) {
        setReceipt(result.data);
        return;
      }
      setErrorMessage(result.message);
    },
  });

  const root = live[0];
  if (!root) return null;

  const text = (item: WebConversationMessage) =>
    item.blocks
      .map((block) => (block.type === "text" ? block.text : ""))
      .join(" ")
      .trim();

  return (
    <div
      className={
        layout === "header"
          ? "flex flex-wrap items-center gap-1.5"
          : "my-3 flex flex-wrap gap-2"
      }
    >
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setSelected(live.slice(0, 50).map((message) => message.id));
          setReceipt(null);
          setErrorMessage("");
          setDialog("extract");
        }}
      >
        Extract memories
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setDialog("save")}>
        Save as memory
      </Button>
      {saved ? (
        <Link
          className="underline"
          href={
            "/w/" +
            workspaceSlug +
            "/memory?scope=conversation&memoryId=" +
            saved
          }
        >
          Open saved memory
        </Link>
      ) : null}
      {dialog === "save" ? (
        <CreateMemoryDialog
          destination={{ scope: "conversation", conversationId }}
          initial={{
            ...EMPTY_MEMORY_HEAD,
            title: text(root).slice(0, 200),
            body: text(root) || null,
            sources: [{ kind: "message", messageId: root.id }],
          }}
          onClose={() => setDialog(null)}
          onSaved={setSaved}
        />
      ) : null}
      {dialog === "extract" ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
        >
          <DialogBackdrop />
          <DialogContent className="max-h-[85vh] space-y-3 overflow-auto">
            <DialogTitle>Extract memories</DialogTitle>
            <DialogDescription>
              Choose up to 50 messages for AI extraction.
            </DialogDescription>
            <Choice
              label="Extraction scope"
              options={["conversation", "personal"]}
              value={scope}
              onChange={setScope}
            />
            {live.map((item) => (
              <Check
                key={item.id}
                label={
                  formatSenderName(item) + " · " + text(item).slice(0, 100)
                }
                checked={selected.includes(item.id)}
                disabled={selected.length >= 50 && !selected.includes(item.id)}
                onChange={(on) =>
                  setSelected(
                    on
                      ? [...selected, item.id]
                      : selected.filter((id) => id !== item.id),
                  )
                }
              />
            ))}
            {errorMessage ? <Alert tone="danger">{errorMessage}</Alert> : null}
            {receipt ? (
              <Alert tone="info">
                Extraction {receipt.extraction.status} ·{" "}
                {receipt.records.length} proposals{" "}
                {receipt.records.map((item) => (
                  <Link
                    key={item.id}
                    className="block underline"
                    href={
                      "/w/" +
                      workspaceSlug +
                      "/memory?scope=" +
                      item.scope +
                      "&memoryId=" +
                      item.id
                    }
                  >
                    {item.title}
                  </Link>
                ))}
              </Alert>
            ) : null}
            <Button
              disabled={!selected.length || extractMutation.isPending}
              onClick={() => void extractMutation.mutateAsync()}
            >
              Extract selected
            </Button>{" "}
            <DialogClose>Close</DialogClose>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
