"use client";

import { Alert } from "@nech/ui";
import * as React from "react";
import type { TagList } from "../../lib/tag-list";
import { TagListField } from "../chrome/tag-field";
import { SourceEditor } from "../knowledge/source-controls";
import { TextField } from "../workspace-chrome";
import { TAG_LIMITS, type MemoryHeadDraft } from "./memory-model";

export function MemoryHeadFields({
  draft,
  setDraft,
  hidden = 0,
  unavailable = false,
}: {
  readonly unavailable?: boolean;
  readonly draft: MemoryHeadDraft;
  readonly setDraft: (head: MemoryHeadDraft) => void;
  readonly hidden?: number;
}): React.JSX.Element {
  const listOf = (field: keyof typeof TAG_LIMITS) => ({
    limit: TAG_LIMITS[field],
    list: { tags: draft[field], typed: draft.typed[field] },
    onChange: ({ tags, typed }: TagList) =>
      setDraft({
        ...draft,
        [field]: tags,
        typed: { ...draft.typed, [field]: typed },
      }),
  });
  return (
    <>
      <TextField
        label="Title"
        value={draft.title}
        onChange={(title) => setDraft({ ...draft, title })}
      />
      <TextField
        label="Summary"
        value={draft.summary ?? ""}
        onChange={(text) => setDraft({ ...draft, summary: text || null })}
      />
      <TextField
        label="Body"
        value={draft.body ?? ""}
        multiline
        onChange={(text) => setDraft({ ...draft, body: text || null })}
      />
      <TagListField label="Tags" {...listOf("tags")} />
      <TagListField label="Knowledge domains" {...listOf("knowledgeDomains")} />
      {unavailable ? null : hidden ? (
        <Alert tone="info">
          {hidden} sources are hidden from you. Source edits were cleared to
          preserve them. Your other edits remain.
        </Alert>
      ) : (
        <SourceEditor
          memory
          value={draft.sources}
          onChange={(sources) =>
            setDraft({ ...draft, sources, sourcesEdited: true })
          }
        />
      )}
    </>
  );
}
