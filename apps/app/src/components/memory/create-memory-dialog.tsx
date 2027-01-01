"use client";

import type { MemoryRecordDto } from "@nech/contracts";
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
import * as React from "react";
import {
  isAmbiguousSubmissionStatus,
  isMemoryKind,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../../lib/m4-client-model";
import { Choice, TextField, useWorkspaceChrome } from "../workspace-chrome";
import { submitMemoryCreate } from "./memory-api";
import { MemoryHeadFields } from "./memory-head-fields";
import {
  EMPTY_MEMORY_HEAD,
  MEMORY_KINDS,
  takeTypedTags,
  type MemoryDestination,
  type MemoryHeadDraft,
} from "./memory-model";

export function CreateMemoryDialog({
  destination,
  onClose,
  onSaved,
  initial = EMPTY_MEMORY_HEAD,
}: {
  readonly destination: MemoryDestination;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
  readonly initial?: MemoryHeadDraft;
}): React.JSX.Element {
  const { workspaceSlug } = useWorkspaceChrome();
  const [draft, setDraft] = React.useState(initial);
  const [kind, setKind] = React.useState<MemoryRecordDto["kind"]>("fact");
  const [status, setStatus] = React.useState("active");
  const [replaces, setReplaces] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState("");
  const pendingKeyRef = React.useRef<PendingSubmissionKey | null>(null);

  const createMutation = useMutation({
    mutationFn: async () => {
      const { title, body, summary, tags, knowledgeDomains, sources } =
        takeTypedTags(draft).head;
      const payload = {
        ...destination,
        kind,
        title,
        body,
        summary,
        tags,
        knowledgeDomains,
        sources,
        requestedStatus: status,
        ...(status === "proposed" && replaces
          ? { replacesMemoryId: replaces }
          : {}),
      };
      const submission = resolveSubmissionKey(
        pendingKeyRef.current,
        JSON.stringify(payload),
        () => crypto.randomUUID(),
      );
      pendingKeyRef.current = submission;
      const result = await submitMemoryCreate({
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
        onSaved(result.data.record.id);
        onClose();
        return;
      }
      setErrorMessage(result.message);
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent className="max-h-[90vh] space-y-3 overflow-y-auto">
        <DialogTitle>Create memory</DialogTitle>
        <DialogDescription>
          Save a {destination.scope} memory.
        </DialogDescription>
        <Choice
          label="Kind"
          options={MEMORY_KINDS}
          value={kind}
          onChange={(value) => {
            if (isMemoryKind(value)) setKind(value);
          }}
        />
        <MemoryHeadFields draft={draft} setDraft={setDraft} />
        <Choice
          label="Requested status"
          value={status}
          options={["active", "proposed"]}
          onChange={setStatus}
        />
        {status === "proposed" ? (
          <TextField
            label="Replaces memory ID"
            value={replaces}
            onChange={setReplaces}
          />
        ) : null}
        {errorMessage ? <Alert tone="danger">{errorMessage}</Alert> : null}
        <div className="flex gap-2">
          <Button
            disabled={createMutation.isPending || !draft.title.trim()}
            onClick={() => {
              const { problem } = takeTypedTags(draft);
              if (problem === null) void createMutation.mutateAsync();
              else setErrorMessage(problem);
            }}
          >
            Save memory
          </Button>
          <DialogClose>Cancel</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
