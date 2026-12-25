"use client";

import type {
  ArtefactListItemDto,
  MemoryRecordDto,
  RequestSummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@nech/ui";
import { Plus } from "lucide-react";
import * as React from "react";
import type { M4ConversationOption } from "../../lib/m4-page-context";
import { HandoffMemoryPinsField } from "./handoff-memory-pins-field";
import {
  isHandoffCreateLocked,
  type CreateHandoffSubmission,
} from "./handoffs-model";

interface CreateHandoffCardProps {
  readonly workspaceSlug: string;
  readonly activeConversations: readonly M4ConversationOption[];
  readonly eligibleRecipients: readonly WorkspaceShellParticipantDto[];
  readonly pickerRequests: readonly RequestSummaryDto[];
  readonly cleanArtefacts: readonly ArtefactListItemDto[];
  readonly creating: boolean;
  readonly createError: string | null;
  readonly pinReview: readonly MemoryRecordDto[] | null;
  readonly onSetCreateError: (message: string | null) => void;
  readonly onClearPinReview: () => void;
  readonly onUpdatePinReview: (next: readonly MemoryRecordDto[]) => void;
  readonly onCancelPinGuard: () => void;
  readonly onCreate: (input: CreateHandoffSubmission) => Promise<unknown>;
}

export function CreateHandoffCard({
  workspaceSlug,
  activeConversations,
  eligibleRecipients,
  pickerRequests,
  cleanArtefacts,
  creating,
  createError,
  pinReview,
  onSetCreateError,
  onClearPinReview,
  onUpdatePinReview,
  onCancelPinGuard,
  onCreate,
}: CreateHandoffCardProps): React.JSX.Element {
  const [conversationId, setConversationId] = React.useState<string>(
    activeConversations[0]?.id ?? "",
  );
  const [recipientId, setRecipientId] = React.useState<string>(
    eligibleRecipients[0]?.participantId ?? "",
  );
  const [linkedRequestId, setLinkedRequestId] = React.useState<string>("none");
  const [title, setTitle] = React.useState("");
  const [objective, setObjective] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [expectedResult, setExpectedResult] = React.useState("");
  const [decisionsText, setDecisionsText] = React.useState("");
  const [constraintsText, setConstraintsText] = React.useState("");
  const [selectedArtefactIds, setSelectedArtefactIds] = React.useState<
    readonly string[]
  >([]);
  const [pins, setPins] = React.useState<readonly MemoryRecordDto[]>([]);

  const requestsForConversation = React.useMemo(
    () => pickerRequests.filter((r) => r.conversationId === conversationId),
    [pickerRequests, conversationId],
  );

  function toggleArtefactSelection(artefactId: string): void {
    setSelectedArtefactIds((prev) =>
      prev.includes(artefactId)
        ? prev.filter((id) => id !== artefactId)
        : [...prev, artefactId],
    );
  }

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (isHandoffCreateLocked(creating, pinReview !== null)) return;
    if (conversationId === "" || recipientId === "") {
      onSetCreateError("Select both a return conversation and a recipient.");
      return;
    }
    if (
      title.trim() === "" ||
      objective.trim() === "" ||
      summary.trim() === "" ||
      expectedResult.trim() === ""
    ) {
      onSetCreateError(
        "Title, objective, summary, and expected result are required.",
      );
      return;
    }
    const created = await onCreate({
      conversationId,
      recipientId,
      linkedRequestId,
      title,
      objective,
      summary,
      expectedResult,
      decisionsText,
      constraintsText,
      selectedArtefactIds,
      cleanArtefacts,
      pins,
    });
    if (created !== null) {
      setTitle("");
      setObjective("");
      setSummary("");
      setExpectedResult("");
      setDecisionsText("");
      setConstraintsText("");
      setSelectedArtefactIds([]);
      setPins([]);
      onClearPinReview();
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create handoff</CardTitle>
        <CardDescription>
          Bundle context and clean artefacts for another participant in a shared
          conversation.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {createError !== null ? (
          <div className="mb-4">
            <Alert tone="danger">
              <AlertDescription>{createError}</AlertDescription>
            </Alert>
          </div>
        ) : null}
        <form
          method="post"
          onSubmit={(e) => void handleSubmit(e)}
          className="grid gap-4 md:grid-cols-2"
        >
          <div>
            <Select
              value={conversationId}
              onValueChange={(value) => {
                if (typeof value === "string") {
                  setConversationId(value);
                  onCancelPinGuard();
                  setPins([]);
                  onClearPinReview();
                  setLinkedRequestId("none");
                }
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Return conversation
              </SelectLabel>
              <SelectTrigger disabled={creating}>
                <SelectValue placeholder="Select conversation" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  {activeConversations.map((conv) => (
                    <SelectItem key={conv.id} value={conv.id}>
                      {conv.label}
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Select
              value={recipientId}
              onValueChange={(value) => {
                if (typeof value === "string") setRecipientId(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Recipient
              </SelectLabel>
              <SelectTrigger disabled={creating}>
                <SelectValue placeholder="Select recipient" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  {eligibleRecipients.map((member) => (
                    <SelectItem
                      key={member.participantId}
                      value={member.participantId}
                    >
                      {member.displayName} ({member.kind})
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              value={linkedRequestId}
              onValueChange={(value) => {
                if (typeof value === "string") setLinkedRequestId(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Linked request (optional)
              </SelectLabel>
              <SelectTrigger disabled={creating}>
                <SelectValue placeholder="Standalone handoff" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  <SelectItem value="none">Standalone handoff</SelectItem>
                  {requestsForConversation.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.title} ({r.status})
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <Field>
            <FieldLabel htmlFor="handoff-title-input">Title</FieldLabel>
            <Input
              id="handoff-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Release verification handoff"
              maxLength={200}
              disabled={creating}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="handoff-expected-input">
              Expected result
            </FieldLabel>
            <Input
              id="handoff-expected-input"
              value={expectedResult}
              onChange={(e) => setExpectedResult(e.target.value)}
              placeholder="Signed-off deployment report"
              disabled={creating}
            />
          </Field>

          <div className="space-y-1.5">
            <Label htmlFor="handoff-objective-input">Objective</Label>
            <Textarea
              id="handoff-objective-input"
              rows={2}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              placeholder="State the handoff goal..."
              disabled={creating}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="handoff-summary-input">Summary</Label>
            <Textarea
              id="handoff-summary-input"
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Summarize current progress and context..."
              disabled={creating}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="handoff-decisions-input">
              Decisions (one per line, optional)
            </Label>
            <Textarea
              id="handoff-decisions-input"
              rows={2}
              value={decisionsText}
              onChange={(e) => setDecisionsText(e.target.value)}
              disabled={creating}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="handoff-constraints-input">
              Constraints (one per line, optional)
            </Label>
            <Textarea
              id="handoff-constraints-input"
              rows={2}
              value={constraintsText}
              onChange={(e) => setConstraintsText(e.target.value)}
              disabled={creating}
            />
          </div>

          <HandoffMemoryPinsField
            workspaceSlug={workspaceSlug}
            conversationId={conversationId}
            creating={creating}
            pins={pins}
            pinReview={pinReview}
            onPinsChange={setPins}
            onUpdatePinReview={onUpdatePinReview}
            onResolvePinReview={(resolved) => {
              setPins(resolved);
              onClearPinReview();
              onSetCreateError(null);
            }}
          />

          {cleanArtefacts.length > 0 ? (
            <div className="space-y-2 md:col-span-2">
              <p className="text-sm font-medium text-ink">
                Attach clean artefacts as evidence
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {cleanArtefacts.map((art) => {
                  const checked = selectedArtefactIds.includes(art.id);
                  return (
                    <div
                      key={art.id}
                      className="flex items-center gap-2 rounded-md border border-edge bg-surface-subtle px-3 py-2"
                    >
                      <Checkbox
                        id={`handoff-art-${art.id}`}
                        checked={checked}
                        onCheckedChange={() => toggleArtefactSelection(art.id)}
                        disabled={creating}
                      />
                      <Label htmlFor={`handoff-art-${art.id}`}>
                        {art.latestVersion?.filename ?? art.title} (v
                        {art.latestVersionNumber})
                      </Label>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="md:col-span-2">
            <Button
              type="submit"
              variant="primary"
              disabled={isHandoffCreateLocked(creating, pinReview !== null)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{creating ? "Creating..." : "Create handoff"}</span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
