"use client";

import type { ArtefactListItemDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldDescription,
  FieldLabel,
  FileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
  Input,
  Textarea,
} from "@nech/ui";
import { Download, FileText, Upload } from "lucide-react";
import * as React from "react";
import {
  APP_UPLOAD_MAX_BYTES,
  fileSizeWords,
  fileStateWords,
  guestFileRefusal,
} from "../../lib/file-words";
import type { FormSendResult } from "../../lib/form-send";
import { describeUnsentFile } from "../../lib/guest-notices";
import type { GuestSessionPublicView } from "../../lib/guest-session-model";
import { artefactScanTone, formatByteSize } from "../../lib/m4-client-model";
import {
  buildUploadSignature,
  canDownloadArtefactVersion,
} from "../artefacts/artefacts-model";
import { READING_WORDS, usePhotoCheck } from "../files/use-photo-check";
import { useFormSend } from "./use-form-send";

export interface UploadDraft {
  readonly file: File | null;
  readonly title: string;
  readonly description: string;
}

export const EMPTY_UPLOAD: UploadDraft = {
  file: null,
  title: "",
  description: "",
};

export const hasUploadContent = (draft: UploadDraft): boolean =>
  draft.file !== null ||
  draft.title.trim() !== "" ||
  draft.description.trim() !== "";

export interface GuestArtefactsPanelProps {
  readonly session: GuestSessionPublicView;
  readonly artefacts: readonly ArtefactListItemDto[];
  readonly loading: boolean;
  readonly uploading: boolean;
  readonly error: string | null;
  readonly draft: UploadDraft;
  readonly onDraftChange: (draft: UploadDraft) => void;
  readonly onUpload: (input: {
    readonly file: File;
    readonly title: string;
    readonly description: string;
    readonly idempotencyKey: string;
  }) => Promise<FormSendResult>;
}

export function GuestArtefactsPanel({
  session,
  artefacts,
  loading,
  uploading,
  error,
  draft,
  onDraftChange,
  onUpload,
}: GuestArtefactsPanelProps): React.JSX.Element | null {
  const canRead = session.scopes.includes("artefacts:read");
  const canWrite = session.scopes.includes("artefacts:write");
  const { file: selectedFile, title, description } = draft;
  const check = usePhotoCheck(selectedFile);
  const cannotSend = uploading || check.kind !== "chosen";
  const [fileInputKey, setFileInputKey] = React.useState(0);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const content =
    selectedFile === null
      ? null
      : buildUploadSignature({
          conversationId: session.conversationId,
          file: selectedFile,
          title,
          description,
        });
  const { notice, send } = useFormSend({
    content,
    shown: content,
    endsKeysWhenEmpty: false,
    describe: describeUnsentFile,
  });

  const problem = localError ?? notice ?? error;

  if (!canRead && !canWrite) return null;

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!canWrite || cannotSend) return;
    if (selectedFile === null) {
      setLocalError("Choose a file to upload.");
      return;
    }
    setLocalError(null);
    const outcome = await send((idempotencyKey) =>
      onUpload({
        file: selectedFile,
        title: title.trim(),
        description: description.trim(),
        idempotencyKey,
      }),
    );
    if (outcome !== "sent") return;
    onDraftChange(EMPTY_UPLOAD);
    setFileInputKey((k) => k + 1);
  }

  return (
    <Card data-testid="guest-artefacts-panel">
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-2 text-base">
          <FileText className="h-4 w-4 text-accent" aria-hidden="true" />
          <span>Files</span>
        </CardTitle>
        <CardDescription className="text-xs">
          Nech checks each file for viruses. You can download it after the
          check.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {problem !== null ? (
          <Alert tone="danger">
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        ) : null}

        {canWrite ? (
          <form
            method="post"
            toolname="nech_upload_artefact_form"
            tooldescription="Upload a file to the Nech quarantine pipeline for this shared thread or channel. Human file selection and submit required."
            onSubmit={(event) => void handleSubmit(event)}
            className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3"
            data-testid="guest-artefact-upload-form"
          >
            <Field>
              <FieldDescription>
                Up to {fileSizeWords(APP_UPLOAD_MAX_BYTES)}
              </FieldDescription>
              <FileInput
                key={fileInputKey}
                id="guest-artefact-file-input"
                disabled={uploading}
                value={selectedFile ? [selectedFile] : []}
                onValueChange={(files) => {
                  const file = files[0] ?? null;
                  const refusal = file === null ? null : guestFileRefusal(file);
                  setLocalError(refusal);
                  onDraftChange({
                    ...draft,
                    file: refusal === null ? file : null,
                  });
                }}
              >
                <FileInputDropzone>
                  <div className="flex flex-wrap items-center gap-2">
                    <FileInputTrigger disabled={uploading}>
                      Choose file
                    </FileInputTrigger>
                    {selectedFile === null ? (
                      <span className="text-xs text-ink-muted">
                        No file selected
                      </span>
                    ) : null}
                  </div>
                </FileInputDropzone>
                {selectedFile !== null ? (
                  <FileInputList>
                    <FileInputItem file={selectedFile}>
                      <span className="truncate text-xs text-ink">
                        {selectedFile.name}
                      </span>
                      <FileInputItemRemove
                        file={selectedFile}
                        aria-label={`Remove ${selectedFile.name}`}
                      >
                        Remove
                      </FileInputItemRemove>
                    </FileInputItem>
                  </FileInputList>
                ) : null}
              </FileInput>
              {check.kind === "refused" ? (
                <Alert tone="danger">
                  <AlertDescription>{check.reason}</AlertDescription>
                </Alert>
              ) : check.kind === "reading" ? (
                <p className="text-xs text-ink-muted">{READING_WORDS}</p>
              ) : null}
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="title">
                <FieldLabel htmlFor="guest-artefact-title">
                  Title (optional)
                </FieldLabel>
                <Input
                  id="guest-artefact-title"
                  name="title"
                  maxLength={200}
                  disabled={uploading}
                  value={title}
                  toolparamdescription="Optional display title for the uploaded artefact"
                  onChange={(event) =>
                    onDraftChange({ ...draft, title: event.target.value })
                  }
                />
              </Field>
              <Field name="description">
                <FieldLabel htmlFor="guest-artefact-description">
                  Description (optional)
                </FieldLabel>
                <Textarea
                  id="guest-artefact-description"
                  name="description"
                  rows={2}
                  maxLength={1000}
                  disabled={uploading}
                  value={description}
                  toolparamdescription="Optional summary of the uploaded file"
                  onChange={(event) =>
                    onDraftChange({ ...draft, description: event.target.value })
                  }
                />
              </Field>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                data-testid="guest-upload-artefact-button"
                disabled={cannotSend}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{uploading ? "Uploading..." : "Upload file"}</span>
              </Button>
            </div>
          </form>
        ) : null}

        {canRead ? (
          loading && artefacts.length === 0 ? (
            <p className="text-sm text-ink-muted">Loading files...</p>
          ) : artefacts.length === 0 ? (
            <p className="text-sm text-ink-muted">No files shared yet.</p>
          ) : (
            <ul
              className="divide-y divide-edge"
              data-testid="guest-artefact-list"
            >
              {artefacts.map((item) => {
                const version = item.latestVersion;
                if (version === null) return null;
                const state = fileStateWords({
                  scanStatus: version.scanStatus,
                  scanVerdict: version.scanVerdict,
                  revoked: version.revokedAt !== null,
                });
                const downloadable = canDownloadArtefactVersion({
                  scanStatus: version.scanStatus,
                  artefactRevoked: item.revokedAt !== null,
                  versionRevoked: version.revokedAt !== null,
                });
                return (
                  <li
                    key={item.id}
                    data-testid={`guest-artefact-${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-sm font-medium text-ink">
                          {item.title ?? version.filename}
                        </span>
                        <Badge
                          tone={artefactScanTone(
                            version.scanStatus,
                            version.revokedAt !== null,
                          )}
                        >
                          {state.label}
                        </Badge>
                      </div>
                      {state.reason !== null ? (
                        <p className="text-sm text-ink">{state.reason}</p>
                      ) : null}
                      <p className="text-xs text-ink-muted">
                        {version.filename} · {version.detectedMimeType} ·{" "}
                        {formatByteSize(version.sizeBytes)} · v
                        {version.versionNumber}
                      </p>
                    </div>
                    {downloadable ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid={`guest-download-artefact-${item.id}`}
                        render={
                          <a
                            href={`/api/guest/artefacts/${encodeURIComponent(item.id)}/download?version=${version.versionNumber}&contactId=${encodeURIComponent(session.contactId)}`}
                            download={version.filename}
                          />
                        }
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </Button>
                    ) : (
                      <Badge tone="neutral">Blocked until clean</Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}
