"use client";

import {
  FileDropArea,
  FileInput,
  type createFileInputController,
} from "@nech/ui";
import * as React from "react";
import type { ChatScope } from "../../lib/chat-memory";
import { addFiles } from "../../lib/chosen-files";
import { whoSeesFiles, type Readers } from "../../lib/readers";
import { useChatMemory } from "../chat-memory-provider";
import { COMPOSER_INPUT_ID } from "../message-composer";

const NO_FILES: File[] = [];

type FilesChange = Parameters<
  NonNullable<React.ComponentProps<typeof FileInput>["onValueChange"]>
>[1];

export function useTakeFiles(
  scope: ChatScope,
): (value: File[], change: FilesChange) => void {
  const memory = useChatMemory();
  return React.useCallback(
    (_value, change) => {
      const target = change.event?.target;
      const isOtherField =
        change.reason === "paste" &&
        target instanceof HTMLTextAreaElement &&
        target.id !== COMPOSER_INPUT_ID;
      if (isOtherField) {
        change.cancel();
        return;
      }
      const draft = memory.getDraft(scope);
      memory.setDraft(
        scope,
        addFiles({
          chosen: draft.files,
          storedCount: draft.artefactVersionIds.length,
          added: change.added,
          isPasted: change.reason === "paste",
          now: new Date(),
          newId: () => crypto.randomUUID(),
        }),
      );
    },
    [memory, scope],
  );
}

export function ChatFileDrop({
  scope,
  controller,
  readers,
  disabled,
  children,
}: {
  readonly scope: ChatScope;
  readonly controller: ReturnType<typeof createFileInputController>;
  readonly readers: Readers;
  readonly disabled: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const takeFiles = useTakeFiles(scope);
  return (
    <FileInput
      multiple
      value={NO_FILES}
      onValueChange={takeFiles}
      controller={controller}
      disabled={disabled}
      className="min-h-0 min-w-0 flex-1 gap-0"
    >
      <FileDropArea
        label={
          readers.channelLabel === null
            ? "Drop your files here"
            : `Drop your files into ${readers.channelLabel}`
        }
        note={whoSeesFiles(readers)}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {children}
      </FileDropArea>
    </FileInput>
  );
}
