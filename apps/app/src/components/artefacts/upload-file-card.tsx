"use client";

import {
  announce,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CompactButton,
  Field,
  FieldDescription,
  FieldLabel,
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from "@nech/ui";
import { Upload } from "lucide-react";
import * as React from "react";
import {
  chooseForLibrary,
  needsOpenApp,
  type ChosenFile,
} from "../../lib/chosen-files";
import { CHAT_FILE_MAX_WORDS } from "../../lib/file-words";
import {
  arrivedWords,
  endWords,
  type LibraryUpload,
} from "../../lib/library-upload";
import type { M4ConversationOption } from "../../lib/m4-page-context";
import { useLibraryState, useLibraryUploads } from "../chat-memory-provider";
import {
  usePhotoCheck,
  READING_WORDS,
  type FileCheck,
} from "../files/use-photo-check";
import { FileTile, type FileTileState } from "../files/file-tile";
import { KeepAppOpen, useSaidSteps } from "../files/large-file-steps";
import { useOptionalWorkspaceId } from "../providers";
import { useFocusAfterRemoval } from "../use-focus-after-removal";
import { useWrittenBefore } from "../use-written-before";

const UNTIL = "the file is there";
const DESCRIPTION_MAX_CHARACTERS = 2_000;
const LOCKED_TEXT_CLASS =
  "read-only:bg-surface-subtle read-only:text-ink-muted";
const CLOSED_BUTTON_CLASS =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-accent";

function tileState(upload: LibraryUpload, check: FileCheck): FileTileState {
  switch (upload.kind) {
    case "none":
    case "stopped":
      return check;
    case "running":
      return upload.progress;
    case "refused":
    case "unknown":
      return { kind: "refused", reason: upload.reason };
  }
}

function closedWords(
  chat: M4ConversationOption | null,
  chosen: ChosenFile | null,
  description: string,
  check: FileCheck,
): string | null {
  if (chat === null)
    return chosen === null
      ? "Choose a chat and a file first."
      : "Choose a chat first.";
  if (chosen === null) return "Choose a file first.";
  if (check.kind === "refused") return "Choose a different file first.";
  if (check.kind === "reading") return READING_WORDS;
  const sent = description.trim().replace(/\r?\n/g, "\r\n");
  return [...sent].length > DESCRIPTION_MAX_CHARACTERS
    ? "Make the description shorter first."
    : null;
}

function StopUpload({
  isStopping,
  onStop,
  moveFocus,
}: {
  readonly isStopping: boolean;
  readonly onStop: () => void;
  readonly moveFocus: () => void;
}): React.JSX.Element {
  const buttonRef = useFocusAfterRemoval(moveFocus);
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="secondary"
      focusableWhenDisabled
      className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      disabled={isStopping}
      onClick={onStop}
    >
      Stop
    </Button>
  );
}

interface UploadFileCardProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly chats: readonly M4ConversationOption[];
  readonly askedChatId: string | undefined;
  readonly onArrived: () => void;
  readonly onOpen: (artefactId: string) => void;
}

export function UploadFileCard({
  workspaceSlug,
  viewerParticipantId,
  chats,
  askedChatId,
  onArrived,
  onOpen,
}: UploadFileCardProps): React.JSX.Element {
  const workspaceId = useOptionalWorkspaceId() ?? "";
  const uploads = useLibraryUploads();
  const state = useLibraryState(workspaceId);
  const { draft, upload, arrived } = state;
  const { chosen, title, description } = draft;
  const result = usePhotoCheck(chosen?.refusal === null ? chosen.file : null);
  const check: FileCheck = chosen?.refusal
    ? { kind: "refused", reason: chosen.refusal }
    : result;
  const wantedChatId = draft.conversationId ?? askedChatId;
  const chat = chats.find(({ id }) => id === wantedChatId) ?? null;
  const formRef = React.useRef<HTMLFormElement>(null);
  const titleRef = React.useRef<HTMLInputElement>(null);
  const descriptionRef = React.useRef<HTMLTextAreaElement>(null);
  const setTitle = (text: string): void =>
    uploads.write(workspaceId, { title: text });
  const setDescription = (text: string): void =>
    uploads.write(workspaceId, { description: text });
  useWrittenBefore(titleRef, title, setTitle);
  useWrittenBefore(descriptionRef, description, setDescription);

  const isRunning = upload.kind === "running";
  const isLocked = isRunning || upload.kind === "unknown";
  const files = React.useMemo(
    () => (chosen === null ? [] : [chosen]),
    [chosen],
  );
  const isLarge = needsOpenApp(files);
  const progress = isRunning ? upload.progress : null;
  const steps = React.useMemo(
    () => (progress === null ? [] : [progress]),
    [progress],
  );
  useSaidSteps(files, steps, UNTIL);

  const words = endWords(state);
  const said = React.useRef(words);
  React.useEffect(() => {
    if (words !== null && words !== said.current) announce(words);
    said.current = words;
  }, [words]);

  React.useEffect(() => {
    toast.dismiss(`library:${workspaceId}`);
  }, [workspaceId]);

  const showArrived = React.useEffectEvent(onArrived);
  React.useEffect(() => {
    if (arrived !== null) showArrived();
  }, [arrived]);

  const toAnnounce = React.useRef<string | null>(null);
  function choose(file: File | null): void {
    if (file === null) return;
    const next = chooseForLibrary(file, crypto.randomUUID());
    toAnnounce.current = next.id;
    uploads.write(workspaceId, { chosen: next });
  }
  React.useEffect(() => {
    if (chosen?.id !== toAnnounce.current || check.kind === "reading") return;
    toAnnounce.current = null;
    announce(
      check.kind === "refused"
        ? `${chosen.name}: ${check.reason}`
        : `${chosen.name} is ready to upload.`,
    );
  }, [chosen, check]);

  const moveFocus = (): void => formRef.current?.focus({ preventScroll: true });
  const closed = isLocked
    ? null
    : closedWords(chat, chosen, description, check);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isRunning || closed !== null) return;
    if (!isLarge) announce(`${chosen?.name ?? ""} is on its way.`);
    if (upload.kind === "unknown") {
      void uploads.tryAgain(workspaceId);
      return;
    }
    if (chat === null) return;
    void uploads.begin({
      workspaceId,
      workspaceSlug,
      participantId: viewerParticipantId,
      conversationId: chat.id,
      label: chat.label,
      href: `/w/${encodeURIComponent(workspaceSlug)}/artefacts`,
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload a file</CardTitle>
        <CardDescription>
          Nech checks each file for viruses. Then the members of the chat can
          open it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          ref={formRef}
          method="post"
          tabIndex={-1}
          aria-label="Upload a file"
          onSubmit={handleSubmit}
          className="grid grid-cols-1 items-start gap-4 outline-none md:grid-cols-2"
        >
          <div className="min-w-0">
            <Select
              value={chat?.id ?? null}
              onValueChange={(value) =>
                uploads.write(workspaceId, { conversationId: value })
              }
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Chat
              </SelectLabel>
              <SelectTrigger disabled={isLocked}>
                <SelectValue
                  placeholder={
                    isLocked ? upload.sending.scope.label : "Select a chat"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  {chats.map(({ id, label }) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <Field>
            <FieldDescription>Up to {CHAT_FILE_MAX_WORDS}</FieldDescription>
            <FileInput
              id="artefact-file-input"
              disabled={isLocked}
              value={chosen === null ? [] : [chosen.file]}
              announcement={() => null}
              onValueChange={(next) => choose(next[0] ?? null)}
            >
              <FileInputDropzone>
                <div className="flex flex-wrap items-center gap-2">
                  <FileInputTrigger disabled={isLocked}>
                    Choose file
                  </FileInputTrigger>
                  {chosen === null ? (
                    <span className="text-xs text-ink-muted">
                      No file selected
                    </span>
                  ) : null}
                </div>
              </FileInputDropzone>
            </FileInput>
          </Field>

          {chosen === null ? null : (
            <div className="min-w-0 md:col-span-2">
              <ul aria-label="File to upload">
                <FileTile
                  key={chosen.id}
                  file={chosen}
                  state={tileState(upload, check)}
                  onRemove={
                    isRunning
                      ? undefined
                      : () => {
                          uploads.write(workspaceId, { chosen: null });
                          moveFocus();
                        }
                  }
                />
              </ul>
              {isRunning ? <KeepAppOpen files={files} until={UNTIL} /> : null}
            </div>
          )}

          <Field>
            <FieldLabel htmlFor="artefact-title-input">
              Title (optional)
            </FieldLabel>
            <Input
              ref={titleRef}
              id="artefact-title-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={chosen?.name ?? "The name of the file"}
              maxLength={200}
              readOnly={isLocked}
              className={LOCKED_TEXT_CLASS}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="artefact-description-input">
              Description (optional)
            </FieldLabel>
            <Textarea
              ref={descriptionRef}
              id="artefact-description-input"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is in the file"
              maxLength={DESCRIPTION_MAX_CHARACTERS}
              readOnly={isLocked}
              className={LOCKED_TEXT_CLASS}
            />
          </Field>

          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ink-muted md:col-span-2">
            <Button
              type="submit"
              variant="primary"
              focusableWhenDisabled
              className={CLOSED_BUTTON_CLASS}
              disabled={isRunning || closed !== null}
              aria-describedby="artefact-upload-closed"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>
                {isRunning
                  ? "Uploading..."
                  : upload.kind === "unknown"
                    ? "Try again"
                    : "Upload a file"}
              </span>
            </Button>
            {isRunning && isLarge ? (
              <StopUpload
                isStopping={upload.isStopping}
                onStop={() => uploads.stop(workspaceId)}
                moveFocus={moveFocus}
              />
            ) : null}
            {arrived === null ? null : (
              <p className="basis-full [overflow-wrap:anywhere]">
                {arrivedWords(arrived)}{" "}
                <CompactButton
                  type="button"
                  variant="secondary"
                  onClick={() => onOpen(arrived.artefactId)}
                >
                  Open
                </CompactButton>
              </p>
            )}
            <p id="artefact-upload-closed">{closed}</p>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
