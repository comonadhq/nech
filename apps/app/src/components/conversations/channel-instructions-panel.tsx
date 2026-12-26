"use client";

import type { GetChannelInstructionsResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Textarea,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import * as React from "react";
import { NOT_SENT, readSaveError, type DraftSave } from "../../lib/draft-save";
import { formatUtcDateTime } from "../../lib/shared";
import type { ItemMemory } from "../../lib/item-memory";
import { useItemDraft } from "../use-item-draft";
import { submitPublishChannelInstructions } from "./conversation-panels-api";
import { canPublishChannelInstructions } from "./conversation-panels-model";

export interface InstructionsDraft {
  readonly body: string;
  readonly version: number;
  readonly save: DraftSave;
}

export function ChannelInstructionsPanel({
  workspaceSlug,
  conversationId,
  instructions,
  canPublish,
  isArchived,
  memory,
  onPublished,
}: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly instructions: GetChannelInstructionsResponseDto;
  readonly canPublish: boolean;
  readonly isArchived: boolean;
  readonly memory?: ItemMemory<InstructionsDraft | null> | undefined;
  readonly onPublished: () => Promise<void>;
}): React.JSX.Element {
  const {
    draft,
    read: readDraft,
    write: writeDraft,
    forget: forgetDraft,
  } = useItemDraft<InstructionsDraft | null>(memory, conversationId, null);
  const published = instructions.latest?.body ?? "";
  const version = instructions.latest?.version ?? 0;
  const isPublished = draft?.save.kind !== "runs" && draft?.body === published;
  React.useEffect(() => {
    if (isPublished) forgetDraft();
  }, [isPublished, forgetDraft]);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setErrorMessage(null);
  }, [conversationId, instructions.latest?.version, instructions.latest?.body]);

  const publishMutation = useMutation({
    networkMode: "always",
    mutationFn: async (body: string) => {
      const sent: InstructionsDraft = {
        body,
        version: draft?.version ?? version,
        save: { kind: "runs" },
      };
      setErrorMessage(null);
      writeDraft(sent);
      const result = await submitPublishChannelInstructions({
        workspaceSlug,
        conversationId,
        body,
      });
      if (!result.ok) {
        setErrorMessage(result.message);
        if (readDraft() === sent)
          writeDraft({
            ...sent,
            save: { kind: "failed", message: result.message },
          });
        return;
      }
      if (readDraft() === sent) forgetDraft();
      try {
        await onPublished();
      } catch {
        setErrorMessage("Unable to refresh channel instructions.");
      }
    },
  });

  const isPublishing = publishMutation.isPending || draft?.save.kind === "runs";
  const draftBody = publishMutation.isPending
    ? publishMutation.variables
    : (draft?.body ?? published);
  const isBehind =
    draft !== null &&
    !isPublished &&
    !isPublishing &&
    draft.version !== version;
  const problem = errorMessage ?? readSaveError(draft?.save);

  function handlePublish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      isPublishing ||
      isBehind ||
      !canPublishChannelInstructions(canPublish, isArchived, draftBody)
    ) {
      return;
    }
    publishMutation.mutate(draftBody);
  }

  return (
    <div className="space-y-5">
      {problem !== null ? (
        <Alert tone="danger">
          <AlertTitle>Publish failed</AlertTitle>
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle>Current channel instructions</CardTitle>
              <CardDescription>
                Readable by active human and agent channel members across tRPC,
                REST, and MCP.
              </CardDescription>
            </div>
            <Badge tone={instructions.latest !== null ? "accent" : "neutral"}>
              {instructions.latest !== null
                ? `v${instructions.latest.version}`
                : "Unset"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {instructions.latest === null ? (
            <p className="text-sm text-ink-muted">
              No instructions published for this channel yet.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="whitespace-pre-wrap break-words rounded-lg border border-edge bg-surface-subtle p-4 text-sm leading-relaxed text-ink">
                {instructions.latest.body}
              </p>
              <p className="text-xs text-ink-muted">
                Published by {instructions.latest.authorDisplayName} ·{" "}
                {formatUtcDateTime(instructions.latest.createdAt)} UTC
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {canPublish && !isArchived ? (
        <Card>
          <CardHeader>
            <CardTitle>Publish new instruction version</CardTitle>
            <CardDescription>
              Each publish appends an immutable numbered version. Previous
              versions stay preserved in history.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form method="post" onSubmit={handlePublish} className="space-y-3">
              {isBehind ? (
                <Alert tone="warning">
                  <AlertDescription>
                    A newer version came after you started. You see it above.
                  </AlertDescription>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    onClick={({ currentTarget }) => {
                      writeDraft({ body: draftBody, version, save: NOT_SENT });
                      currentTarget
                        .closest("form")
                        ?.querySelector("textarea")
                        ?.focus();
                    }}
                  >
                    Keep my text
                  </Button>
                </Alert>
              ) : null}
              <Label htmlFor="channel-instructions-editor">
                Instruction body
              </Label>
              <Textarea
                id="channel-instructions-editor"
                rows={5}
                value={draftBody}
                onChange={({ target: { value } }) =>
                  value === published
                    ? forgetDraft()
                    : writeDraft({
                        body: value,
                        version: draft?.version ?? version,
                        save: draft?.save ?? NOT_SENT,
                      })
                }
                placeholder="Define goals, escalation rules, and tool boundaries for this channel..."
                disabled={isPublishing}
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    isPublishing ||
                    isBehind ||
                    !canPublishChannelInstructions(
                      canPublish,
                      isArchived,
                      draftBody,
                    )
                  }
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isPublishing ? "Publishing..." : `Publish v${version + 1}`}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {instructions.versions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>
              Version history ({instructions.versions.length})
            </CardTitle>
            <CardDescription>
              Append-only audit trail of all published instruction versions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {instructions.versions.map((version) => (
                <li
                  key={version.id}
                  data-testid={`instruction-version-${version.version}`}
                  className="rounded-lg border border-edge bg-surface-subtle p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">v{version.version}</Badge>
                      <span className="text-xs font-medium text-ink">
                        {version.authorDisplayName}
                      </span>
                    </div>
                    <time
                      dateTime={version.createdAt}
                      className="text-xs text-ink-muted"
                    >
                      {formatUtcDateTime(version.createdAt)} UTC
                    </time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-ink-secondary">
                    {version.body}
                  </p>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
