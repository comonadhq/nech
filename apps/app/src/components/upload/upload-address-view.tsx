"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldDescription,
  FileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
} from "@nech/ui";
import * as React from "react";
import { CHAT_FILE_MAX_WORDS, fileSizeWords } from "../../lib/file-words";
import {
  nameWords,
  uploadProblem,
  type UploadAddress,
  type UploadPageState,
} from "../../lib/upload-address";
import { READING_WORDS, usePhotoCheck } from "../files/use-photo-check";
import { useUploadAddress } from "./use-upload-address";

const TOO_LARGE = uploadProblem({
  kind: "answer",
  status: 413,
  retryAfter: null,
  body: undefined,
});

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Name({ children }: { readonly children: string }): React.JSX.Element {
  return (
    <bdi className="font-medium text-ink [overflow-wrap:anywhere]">
      {children}
    </bdi>
  );
}

function AddressLine({
  address,
}: {
  readonly address: UploadAddress;
}): React.JSX.Element {
  return (
    <p className="text-sm text-ink-secondary" data-testid="upload-address-line">
      The file goes from {address.senderWords}
      <Name>{address.senderName}</Name> to <Name>{address.chatName}</Name> in{" "}
      <Name>{address.workspaceName}</Name>. The link ends at{" "}
      {clockTime(address.expiresAt)}.
    </p>
  );
}

function ChooseFile({
  address,
  problem,
  retryFile,
  onSend,
}: {
  readonly address: UploadAddress;
  readonly problem: string | null;
  readonly retryFile: File | null;
  readonly onSend: (file: File) => void;
}): React.JSX.Element {
  const [file, setFile] = React.useState<File | null>(retryFile);
  const isTooLarge = file !== null && file.size > address.maxBytes;
  const check = usePhotoCheck(isTooLarge || file === retryFile ? null : file);
  const cannotSend = isTooLarge || check.kind !== "chosen";
  const words = isTooLarge
    ? TOO_LARGE
    : check.kind === "refused"
      ? check.reason
      : file === retryFile
        ? problem
        : null;
  return (
    <>
      <AddressLine address={address} />
      <p className="text-sm text-ink-secondary">
        {address.isChatNamed
          ? null
          : "This page cannot show who is in this chat. Ask your AI who gets the file. "}
        Others in this chat can open the file. Continue only if your own AI gave
        you this link just now. Nech does not check these names.
      </p>
      {words !== null ? (
        <Alert tone="danger">
          <AlertDescription>{words}</AlertDescription>
        </Alert>
      ) : null}
      <form
        method="post"
        className="space-y-4"
        data-testid="upload-address-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (file !== null && !cannotSend) onSend(file);
        }}
      >
        <Field className="grid-cols-1">
          <FileInput
            id="upload-address-file"
            value={file === null ? [] : [file]}
            onValueChange={(files) => setFile(files[0] ?? null)}
          >
            <FileInputDropzone>
              <FileInputTrigger>Choose a file</FileInputTrigger>
              <FieldDescription>Up to {CHAT_FILE_MAX_WORDS}</FieldDescription>
            </FileInputDropzone>
            {file !== null ? (
              <FileInputList>
                <FileInputItem file={file}>
                  <span className="min-w-0 truncate text-sm text-ink">
                    <bdi>{nameWords(file.name)}</bdi>
                  </span>
                  <span className="shrink-0 text-xs text-ink-muted">
                    {fileSizeWords(file.size)}
                  </span>
                  <FileInputItemRemove
                    file={file}
                    aria-label={`Remove ${nameWords(file.name)}`}
                  >
                    Remove
                  </FileInputItemRemove>
                </FileInputItem>
              </FileInputList>
            ) : null}
          </FileInput>
          {check.kind === "reading" ? (
            <p className="text-sm text-ink-muted">{READING_WORDS}</p>
          ) : null}
        </Field>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={file === null || cannotSend}
        >
          Send the file
        </Button>
      </form>
    </>
  );
}

function Stored({
  address,
  isStillWatched,
  isSentHere,
}: {
  readonly address: UploadAddress;
  readonly isStillWatched: boolean;
  readonly isSentHere: boolean;
}): React.JSX.Element {
  const file = <Name>{address.filename}</Name>;
  const chat = <Name>{address.chatName}</Name>;
  const fromSomebody = (
    <Alert tone="info">
      <AlertTitle>This link has a file already</AlertTitle>
      <AlertDescription>
        {file} came through this link to {chat}. If you did not send it, tell
        your AI.
      </AlertDescription>
    </Alert>
  );
  switch (address.state) {
    case "ready":
      if (!isSentHere) return fromSomebody;
      return (
        <Alert tone="success">
          <AlertTitle>Your file is ready</AlertTitle>
          <AlertDescription>
            {file} is in {chat}. Tell your AI that you sent it.
          </AlertDescription>
        </Alert>
      );
    case "refused":
      return (
        <Alert tone="danger">
          <AlertTitle>Nech could not accept this file</AlertTitle>
          <AlertDescription>
            Nobody can open {file}. Ask your AI for a new link and send the file
            again. If this happens a second time, send a different file.
          </AlertDescription>
        </Alert>
      );
    case "removed":
      return (
        <Alert tone="warning">
          <AlertTitle>Somebody took this file back</AlertTitle>
          <AlertDescription>
            Nobody can open {file} now. To send a file again, ask your AI for a
            new link.
          </AlertDescription>
        </Alert>
      );
    case "checking":
    case "open":
      if (!isSentHere) return fromSomebody;
      return (
        <Alert tone="info">
          <AlertTitle>Nech has your file</AlertTitle>
          <AlertDescription>
            {isStillWatched ? (
              <>Nech checks {file} for viruses now. This takes some seconds.</>
            ) : (
              <>
                This page does not know yet if {file} passed the check for
                viruses. Tell your AI that you sent it.
              </>
            )}
          </AlertDescription>
        </Alert>
      );
    default: {
      const unhandled: never = address.state;
      return unhandled;
    }
  }
}

export function UploadAddressContent({
  state,
  onSend,
  onLookAgain,
}: {
  readonly state: UploadPageState;
  readonly onSend: (file: File) => void;
  readonly onLookAgain: () => void;
}): React.JSX.Element {
  switch (state.kind) {
    case "loading":
      return <p className="text-sm text-ink-muted">Nech opens the link.</p>;
    case "no_link":
      return (
        <Alert tone="warning">
          <AlertTitle>This link is not complete</AlertTitle>
          <AlertDescription>
            Copy the full link that your AI gave you, and open it again.
          </AlertDescription>
        </Alert>
      );
    case "sent_before":
      return (
        <Alert tone="info">
          <AlertTitle>You sent a file with this link</AlertTitle>
          <AlertDescription>
            Ask your AI if it is there. To send a different file, ask your AI
            for a new link.
          </AlertDescription>
        </Alert>
      );
    case "ended":
      return (
        <Alert tone="warning">
          <AlertTitle>This link ended</AlertTitle>
          <AlertDescription>
            {state.wasSent
              ? "Your file may be in the chat already. Ask your AI to look before you send it again."
              : "A link works for 15 minutes at most and for one file. Ask your AI for a new one."}
          </AlertDescription>
        </Alert>
      );
    case "unreachable":
      return (
        <Alert tone="danger">
          <AlertTitle>Nech could not open this link</AlertTitle>
          <AlertDescription className="space-y-3">
            <span className="block">{state.words}</span>
            <Button size="sm" onClick={onLookAgain}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      );
    case "open":
      return (
        <ChooseFile
          address={state.address}
          problem={state.problem}
          retryFile={state.file}
          onSend={onSend}
        />
      );
    case "sending":
      return (
        <>
          <AddressLine address={state.address} />
          <Progress value={state.percent}>
            <ProgressLabel className="[overflow-wrap:anywhere]">
              {state.percent < 100
                ? `Sending ${nameWords(state.filename)}, ${state.percent} %`
                : `Nech saves ${nameWords(state.filename)}`}
            </ProgressLabel>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
          <p className="text-sm text-ink-muted">
            Keep this page open until the file is there.
          </p>
        </>
      );
    case "stored":
      return (
        <Stored
          address={state.address}
          isStillWatched={state.isStillWatched}
          isSentHere={state.isSentHere}
        />
      );
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export function UploadAddressPage({
  apiOrigin,
}: {
  readonly apiOrigin: string;
}): React.JSX.Element {
  const { state, send, lookAgain } = useUploadAddress(apiOrigin);
  const content = React.useRef<HTMLDivElement>(null);
  const hasActed = React.useRef(false);
  React.useEffect(() => {
    if (hasActed.current) content.current?.focus();
  }, [state.kind]);
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">
        Send a file to a chat
      </h1>
      <div
        ref={content}
        tabIndex={-1}
        data-testid="upload-address-content"
        className="space-y-5 outline-none"
        aria-live={state.kind === "sending" ? "off" : "polite"}
      >
        <UploadAddressContent
          state={state}
          onSend={(file) => {
            hasActed.current = true;
            send(file);
          }}
          onLookAgain={() => {
            hasActed.current = true;
            lookAgain();
          }}
        />
      </div>
    </main>
  );
}
