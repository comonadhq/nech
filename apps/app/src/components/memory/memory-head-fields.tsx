"use client";

import { Alert } from "@nech/ui";
import * as React from "react";
import { SourceEditor } from "../knowledge/source-controls";
import { MultiChoice, TextField } from "../workspace-chrome";
import type { MemoryHeadDraft } from "./memory-model";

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
      <MultiChoice
        label="Tags"
        limit={16}
        values={draft.tags}
        onChange={(tags) => setDraft({ ...draft, tags })}
      />
      <MultiChoice
        label="Knowledge domains"
        values={draft.knowledgeDomains}
        onChange={(knowledgeDomains) =>
          setDraft({ ...draft, knowledgeDomains })
        }
      />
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
