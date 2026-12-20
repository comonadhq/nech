"use client";

import type { GetMemoryResponseDto, MemoryRecordDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  beginEphemeralMutation,
  cancelEphemeralMutation,
  consumeEphemeralMutation,
  EPHEMERAL_MUTATION_OPTIONS,
  initialEphemeralMutationState,
  settleEphemeralMutation,
  type EphemeralMutationState,
} from "../../lib/ephemeral-mutation";
import { isAmbiguousSubmissionStatus } from "../../lib/m4-client-model";
import * as model from "../../lib/m5-client-model";
import {
  Choice,
  ConfirmAction,
  TextField,
  useWorkspaceChrome,
} from "../workspace-chrome";
import { submitMemoryAction } from "./memory-api";
import { MemoryHeadFields } from "./memory-head-fields";
import {
  editableMemoryHead,
  evaluateMemoryVersionGuard,
  type MemoryAction,
} from "./memory-model";

export interface MemoryEditorProps {
  readonly detail: GetMemoryResponseDto;
  readonly target: MemoryRecordDto | null;
  readonly action: MemoryAction;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly reload: () => Promise<void>;
  readonly unavailable: boolean;
}

export function MemoryEditor({
  detail,
  target,
  action,
  onClose,
  onSaved,
  reload,
  unavailable,
}: MemoryEditorProps): React.JSX.Element {
  const { record, latestSources } = detail;
  const { workspaceSlug } = useWorkspaceChrome();
  const [draft, setDraft] = React.useState(() => editableMemoryHead(detail));
  const [observed, observe] = React.useState({ record, target });
  const [conflict, setConflict] = React.useState<number | null>(null);
  const [recovering, setRecovering] = React.useState(false);
  const [resolution, setResolution] = React.useState("kept");
  const [note, setNote] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [claim, setClaim] = React.useState("");
  const [other, setOther] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState("");
  const [pendingWrite, setPendingWrite] =
    React.useState<model.PendingAmbiguousMemoryWrite | null>(null);

  const expectedVersion = observed.record.currentVersion;
  const replacing = action === "confirm" && !!record.replacesMemoryId;
  const editing =
    action === "update" || (action === "resolve" && resolution === "updated");
  const hidden = latestSources.filter((source) => source.redacted).length;

  const mountedRef = React.useRef(true);
  const resetSubmitRef = React.useRef<() => void>(() => undefined);
  const submitSlotRef = React.useRef<
    EphemeralMutationState<model.PendingAmbiguousMemoryWrite>
  >(initialEphemeralMutationState());

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    return () => {
      const cancelled = cancelEphemeralMutation(submitSlotRef.current);
      submitSlotRef.current = cancelled.state;
      if (cancelled.shouldResetMutation) {
        resetSubmitRef.current();
      }
    };
  }, [workspaceSlug, record.id, action]);

  const submitMutation = useMutation<
    Awaited<ReturnType<typeof submitMemoryAction>>,
    Error,
    number
  >({
    ...EPHEMERAL_MUTATION_OPTIONS,
    mutationFn: async (runId) => {
      const consumed = consumeEphemeralMutation(submitSlotRef.current, runId);
      submitSlotRef.current = consumed.state;
      const submission = consumed.payload;
      if (submission === null) {
        return {
          ok: false,
          status: null,
          message: "Unable to save changes.",
          failure: null,
        };
      }
      return submitMemoryAction({
        workspaceSlug,
        memoryId: record.id,
        fields: submission.fields,
        idempotencyKey: submission.idempotencyKey,
      });
    },
    onMutate: () => {
      setErrorMessage("");
    },
  });

  resetSubmitRef.current = submitMutation.reset;

  const guard = evaluateMemoryVersionGuard({
    conflictVersion: conflict,
    observedVersion: expectedVersion,
    currentVersion: record.currentVersion,
    replacing,
    observedTargetVersion: observed.target?.currentVersion,
    currentTargetVersion: target?.currentVersion,
    hasTarget: target !== null,
    busy: submitMutation.isPending,
    recovering,
    unavailable,
  });

  React.useLayoutEffect(() => {
    setDraft((previous) =>
      model.reconcileMemoryDraftSources(previous, latestSources, unavailable),
    );
  }, [unavailable, latestSources]);

  async function submitResolved(submission: model.PendingAmbiguousMemoryWrite) {
    const started = beginEphemeralMutation(submitSlotRef.current, submission);
    if (!started.accepted) return;
    submitSlotRef.current = started.state;
    let settledActive = false;
    let result: Awaited<ReturnType<typeof submitMemoryAction>>;
    try {
      result = await submitMutation.mutateAsync(started.runId);
    } finally {
      const settled = settleEphemeralMutation(
        submitSlotRef.current,
        started.runId,
      );
      submitSlotRef.current = settled.state;
      settledActive = settled.shouldResetMutation;
      if (settled.shouldResetMutation) {
        submitMutation.reset();
      }
    }
    if (!settledActive || !mountedRef.current) return;
    if (result.ok) {
      setPendingWrite(null);
      onSaved();
      return;
    }
    if (isAmbiguousSubmissionStatus(result.status)) {
      setPendingWrite(submission);
      setErrorMessage(result.message);
      return;
    }
    setPendingWrite(null);
    if (
      result.status === 409 &&
      result.failure?.code === "MEMORY_VERSION_CONFLICT"
    ) {
      const details = result.failure.details;
      if (!details || !model.memoryConflictReloadIds(record, details).length) {
        setErrorMessage(result.message);
        return;
      }
      setConflict(details.currentVersion);
      setRecovering(true);
      try {
        await reload();
      } finally {
        if (mountedRef.current) {
          setRecovering(false);
        }
      }
      if (mountedRef.current) {
        setErrorMessage("");
      }
      return;
    }
    setErrorMessage(result.message);
  }

  async function save() {
    if (guard.blocked) return;
    const trimmedNote = note.trim();
    const trimmedClaim = claim.trim();
    const optionalNote = trimmedNote ? { note: trimmedNote } : {};
    const bound = { expectedVersion, idempotencyKey: crypto.randomUUID() };
    function build(): model.MemoryActionBody | undefined {
      switch (action) {
        case "confirm":
          return model.buildMemoryConfirmBody(
            observed.record,
            observed.target,
            bound.idempotencyKey,
            trimmedNote || undefined,
          );
        case "reject":
        case "archive":
          return { ...bound, action, ...optionalNote };
        case "dispute":
          return {
            ...bound,
            action,
            reason,
            ...(trimmedClaim ? { claim: trimmedClaim } : {}),
            ...(other ? { conflictingMemoryId: other } : {}),
          };
        case "supersede":
          return {
            ...bound,
            action,
            replacementMemoryId: other,
            ...optionalNote,
          };
        case "update":
          return model.buildMemoryEditBody(
            {
              ...bound,
              action,
              ...draft,
              ...(trimmedNote ? { changeReason: trimmedNote } : {}),
            },
            latestSources,
          );
        case "resolve":
          return resolution === "kept"
            ? { ...bound, action, resolution, ...optionalNote }
            : model.buildMemoryEditBody(
                {
                  ...bound,
                  action,
                  resolution: "updated",
                  ...draft,
                  ...optionalNote,
                },
                latestSources,
              );
      }
      const unreachable: never = action;
      return unreachable;
    }
    const body = build();
    if (!body) return;
    await submitResolved(model.resolveMemorySubmission(pendingWrite, body));
  }

  return (
    <div
      className="space-y-3 border-t border-edge pt-4"
      data-testid="memory-editor"
    >
      <h3 className="font-semibold capitalize">{action} memory</h3>
      {replacing ? (
        <p>
          Replacement target · {target?.title} · version{" "}
          {target?.currentVersion} · expectedReplacedVersion{" "}
          {observed.target?.currentVersion}
        </p>
      ) : null}
      {pendingWrite !== null && guard.changed ? (
        <Alert tone="danger" className="space-y-2">
          <p>
            The previous save did not confirm, and this memory is now version{" "}
            {guard.targetChanged
              ? target?.currentVersion
              : (conflict ?? record.currentVersion)}
            . Retry to verify whether your save already committed.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={submitMutation.isPending || recovering || unavailable}
              variant="secondary"
              onClick={() => void submitResolved(pendingWrite)}
            >
              Retry previous save
            </Button>
            <Button
              disabled={recovering || unavailable || (replacing && !target)}
              variant="secondary"
              onClick={() => {
                observe({ record, target });
                setConflict(null);
                setErrorMessage("");
              }}
            >
              Review and save again
            </Button>
          </div>
        </Alert>
      ) : guard.changed ? (
        <Alert tone="danger">
          This memory changed. It is now version{" "}
          {guard.targetChanged
            ? target?.currentVersion
            : (conflict ?? record.currentVersion)}
          . Review it, then save again.
          <Button
            disabled={recovering || unavailable || (replacing && !target)}
            variant="secondary"
            onClick={() => {
              observe({ record, target });
              setConflict(null);
              setErrorMessage("");
            }}
          >
            Review and save again
          </Button>
        </Alert>
      ) : null}
      {unavailable ? (
        <div className="flex flex-wrap items-center gap-2">
          <p>Your draft remains available to copy.</p>
          <Button
            variant="secondary"
            disabled={recovering}
            onClick={() =>
              void (async () => {
                setRecovering(true);
                try {
                  await reload();
                } finally {
                  setRecovering(false);
                }
              })()
            }
          >
            Retry reload
          </Button>
        </div>
      ) : null}
      {action === "resolve" ? (
        <Choice
          label="Resolution"
          options={["kept", "updated"]}
          value={resolution}
          onChange={setResolution}
        />
      ) : null}
      {editing ? (
        <MemoryHeadFields
          draft={draft}
          setDraft={setDraft}
          hidden={hidden}
          unavailable={unavailable}
        />
      ) : null}
      {action === "dispute" ? (
        <>
          <TextField label="Reason" value={reason} onChange={setReason} />
          <TextField label="Claim" value={claim} onChange={setClaim} />
          <TextField
            label="Conflicting memory ID"
            value={other}
            onChange={setOther}
          />
        </>
      ) : (
        <TextField
          label={action === "update" ? "Change reason" : "Note"}
          value={note}
          onChange={setNote}
        />
      )}
      {action === "supersede" ? (
        <TextField
          label="Replacement memory ID"
          value={other}
          onChange={setOther}
        />
      ) : null}
      {errorMessage ? <Alert tone="danger">{errorMessage}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {action === "archive" ? (
          <ConfirmAction
            label="Archive memory"
            disabled={guard.blocked}
            onConfirm={() => void save()}
          />
        ) : (
          <Button
            disabled={guard.blocked || (editing && !draft.title.trim())}
            onClick={() => void save()}
          >
            Save {action}
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
