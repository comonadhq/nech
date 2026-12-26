"use client";

import {
  CompactButton,
  FileInput,
  FileInputTrigger,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  type createFileInputController,
} from "@nech/ui";
import { Camera, Plus } from "lucide-react";
import type * as React from "react";
import type { ChatScope } from "../../lib/chat-memory";
import { sayNothing, useTakeFiles } from "./chat-file-drop";

const NO_FILES: File[] = [];

export function AddFilesButton({
  controller,
  hasStoredFiles,
  disabled,
  onShowStoredFiles,
}: {
  readonly controller: ReturnType<typeof createFileInputController>;
  readonly hasStoredFiles: boolean;
  readonly disabled: boolean;
  readonly onShowStoredFiles: () => void;
}): React.JSX.Element {
  return (
    <Menu>
      <MenuTrigger
        disabled={disabled}
        aria-label="Attach files"
        render={
          <CompactButton type="button" size="bar-icon" variant="ghost">
            <Plus className="size-4.5" aria-hidden="true" />
          </CompactButton>
        }
      />
      <MenuContent side="top" align="start">
        <MenuItem onSelect={() => controller.open()}>From this device</MenuItem>
        <MenuItem disabled={!hasStoredFiles} onSelect={onShowStoredFiles}>
          From this chat
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function TakePhotoButton({
  scope,
  inputId,
  disabled,
}: {
  readonly scope: ChatScope;
  readonly inputId: string;
  readonly disabled: boolean;
}): React.JSX.Element {
  return (
    <FileInput
      value={NO_FILES}
      announcement={sayNothing}
      onValueChange={useTakeFiles(scope, inputId)}
      accept="image/*"
      capture="environment"
      disabled={disabled}
      className="hidden touch:@min-[18rem]/field:flex"
    >
      <FileInputTrigger look="icon" aria-label="Take a photo">
        <Camera className="size-5" aria-hidden="true" />
      </FileInputTrigger>
    </FileInput>
  );
}
