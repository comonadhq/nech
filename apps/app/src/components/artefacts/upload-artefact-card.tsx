"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  FileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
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
} from "@nech/ui";
import { Upload } from "lucide-react";
import * as React from "react";
import { libraryFileRefusal } from "../../lib/chosen-files";
import type { M4ConversationOption } from "../../lib/m4-page-context";
import { useWrittenBefore } from "../use-written-before";
import type { UploadArtefactSubmission } from "./artefacts-model";

interface UploadArtefactCardProps {
  readonly activeConversations: readonly M4ConversationOption[];
  readonly uploading: boolean;
  readonly uploadError: string | null;
  readonly onSetUploadError: (message: string | null) => void;
  readonly onUpload: (input: UploadArtefactSubmission) => Promise<unknown>;
}

export function UploadArtefactCard({
  activeConversations,
  uploading,
  uploadError,
  onSetUploadError,
  onUpload,
}: UploadArtefactCardProps): React.JSX.Element {
  const [uploadConversationId, setUploadConversationId] =
    React.useState<string>(activeConversations[0]?.id ?? "");
  const [uploadTitle, setUploadTitle] = React.useState("");
  const [uploadDescription, setUploadDescription] = React.useState("");
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = React.useState(0);
  const titleRef = React.useRef<HTMLInputElement>(null);
  const descriptionRef = React.useRef<HTMLTextAreaElement>(null);
  useWrittenBefore(titleRef, uploadTitle, setUploadTitle);
  useWrittenBefore(descriptionRef, uploadDescription, setUploadDescription);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (uploading) return;
    if (uploadConversationId === "") {
      onSetUploadError("Select a conversation before uploading.");
      return;
    }
    if (selectedFile === null) {
      onSetUploadError("Choose a file to upload.");
      return;
    }
    const uploaded = await onUpload({
      conversationId: uploadConversationId,
      title: uploadTitle,
      description: uploadDescription,
      file: selectedFile,
    });
    if (uploaded !== null) {
      setUploadTitle("");
      setUploadDescription("");
      setSelectedFile(null);
      setFileInputKey((k) => k + 1);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload artefact</CardTitle>
        <CardDescription>
          Nech checks each file for viruses. Then the members of the
          conversation can open it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {uploadError !== null ? (
          <div className="mb-4">
            <Alert tone="danger">
              <AlertDescription>{uploadError}</AlertDescription>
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
              value={uploadConversationId}
              onValueChange={(value) => {
                if (typeof value === "string") setUploadConversationId(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Conversation
              </SelectLabel>
              <SelectTrigger disabled={uploading}>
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

          <Field>
            <FieldLabel>Choose file</FieldLabel>
            <FileInput
              key={fileInputKey}
              id="artefact-file-input"
              disabled={uploading}
              value={selectedFile ? [selectedFile] : []}
              onValueChange={(files) => {
                const file = files[0] ?? null;
                const refusal = file === null ? null : libraryFileRefusal(file);
                onSetUploadError(refusal);
                setSelectedFile(refusal === null ? file : null);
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
          </Field>

          <Field>
            <FieldLabel htmlFor="artefact-title-input">
              Title (optional)
            </FieldLabel>
            <Input
              ref={titleRef}
              id="artefact-title-input"
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Release checklist report"
              maxLength={200}
              disabled={uploading}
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
              value={uploadDescription}
              onChange={(e) => setUploadDescription(e.target.value)}
              placeholder="Optional summary of file contents..."
              disabled={uploading}
            />
          </Field>

          <div className="md:col-span-2">
            <Button type="submit" variant="primary" disabled={uploading}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{uploading ? "Uploading..." : "Upload artefact"}</span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
