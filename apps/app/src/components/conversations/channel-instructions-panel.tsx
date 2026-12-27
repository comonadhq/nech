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

function settleDraft(
  draft: InstructionsDraft | null,
  { latest, versions }: GetChannelInstructionsResponseDto,
): InstructionsDraft | null {
  if (draft === null) return null;
  const { body, version, save } = draft;
  switch (save.kind) {
    case "runs":
      return draft;
    case "none":
      return body === (latest?.body ?? "") ? null : draft;
    case "failed": {
      const arrived = versions.find(
        (one) => one.version > version && one.body === (save.sent ?? body),
      );
      if (arrived === undefined) return draft;
      return body === arrived.body
        ? null
        : { body, version: arrived.version, save: NOT_SENT };
    }
    default: {
      const unhandled: never = save;
      return unhandled;
    }
  }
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
    draft: stored,
    read: readDraft,
    write: writeDraft,
    forget: forgetDraft,
  } = useItemDraft<InstructionsDraft | null>(memory, conversationId, null);
  const published = instructions.latest?.body ?? "";
  const version = instructions.latest?.version ?? 0;
  const draft = settleDraft(stored, instructions);
  React.useEffect(() => {
    if (draft === stored) return;
    if (draft === null) forgetDraft();
    else writeDraft(draft);
  }, [draft, stored, forgetDraft, writeDraft]);

  const publishMutation = useMutation({
    networkMode: "always",
    mutationFn: async (body: string) => {
      const sent: InstructionsDraft = {
        body,
        version: draft?.version ?? version,
        save: { kind: "runs" },
      };
      writeDraft(sent);
      const result = await submitPublishChannelInstructions({
        workspaceSlug,
        conversationId,
        body,
      });
      if (!result.ok) {
        if (readDraft() === sent)
          writeDraft({
            ...sent,
            save: {
              kind: "failed",
              message: result.message,
              isUnknown: result.isUnknown,
              sent: body,
            },
          });
        return;
      }
      if (readDraft() === sent) forgetDraft();
      await onPublished();
    },
  });

  const isPublishing = publishMutation.isPending || draft?.save.kind === "runs";
  const draftBody = publishMutation.isPending
    ? publishMutation.variables
    : (draft?.body ?? published);
  const isBehind = draft !== null && !isPublishing && draft.version !== version;
  const save = draft?.save;
  const problem = readSaveError(save);
  const mayPublish =
    !isPublishing &&
    !isBehind &&
    draftBody !== published &&
    canPublishChannelInstructions(canPublish, isArchived, draftBody);

  function handlePublish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mayPublish) return;
    publishMutation.mutate(draftBody);
  }

  return (
    <div className="space-y-5">
      {problem !== null ? (
        <Alert tone="danger">
          <AlertTitle>
            {save?.kind === "failed" && save.isUnknown === true
              ? "Nech does not know if your text is published"
              : "Publish failed"}
          </AlertTitle>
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
              Each publish makes a new version, and the older ones stay in the
              list below. An AI that reads the instructions gets the newest
              version first.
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
                <Button type="submit" variant="primary" disabled={!mayPublish}>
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
