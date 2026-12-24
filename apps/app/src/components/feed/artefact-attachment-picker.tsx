"use client";

import { Button } from "@nech/ui";
import { Paperclip } from "lucide-react";
import type * as React from "react";
import type { AttachableArtefactOption } from "../../lib/m4-client-model";

export interface ArtefactAttachmentPickerProps {
  readonly artefacts: readonly AttachableArtefactOption[];
  readonly selectedVersionIds: readonly string[];
  readonly disabled?: boolean | undefined;
  readonly onChange: (nextIds: readonly string[]) => void;
}

export function ArtefactAttachmentPicker({
  artefacts,
  selectedVersionIds,
  disabled = false,
  onChange,
}: ArtefactAttachmentPickerProps): React.JSX.Element | null {
  const selectedSet = new Set(selectedVersionIds);
  const listed = new Set(artefacts.map((item) => item.versionId));
  const unavailable = selectedVersionIds.filter((id) => !listed.has(id));
  if (artefacts.length === 0 && unavailable.length === 0) return null;

  function toggleVersion(versionId: string): void {
    if (selectedSet.has(versionId)) {
      onChange(selectedVersionIds.filter((id) => id !== versionId));
    } else if (selectedVersionIds.length < 10) {
      onChange([...selectedVersionIds, versionId]);
    }
  }

  return (
    <div className="space-y-1.5" data-testid="artefact-attachment-picker">
      <p className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Attach clean artefacts (max 10)</span>
      </p>
      <div className="flex max-h-[min(8rem,20dvh)] flex-wrap gap-1.5 overflow-y-auto p-0.5">
        {unavailable.map((versionId) => (
          <Button
            key={versionId}
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled}
            className="h-7 px-2 text-xs"
            data-testid="unavailable-artefact-chip"
            onClick={() => toggleVersion(versionId)}
          >
            Remove a file that is not available
          </Button>
        ))}
        {artefacts.map((item) => {
          const isSelected = selectedSet.has(item.versionId);
          return (
            <Button
              key={item.versionId}
              type="button"
              size="sm"
              variant={isSelected ? "primary" : "secondary"}
              aria-pressed={isSelected}
              disabled={disabled}
              className="h-7 px-2 text-xs"
              data-testid="attach-artefact-chip"
              data-version-id={item.versionId}
              onClick={() => toggleVersion(item.versionId)}
            >
              {item.filename} (v{item.versionNumber})
            </Button>
          );
        })}
      </div>
    </div>
  );
}
