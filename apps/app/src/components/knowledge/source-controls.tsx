"use client";

import type { MemorySourceViewDto } from "@nech/contracts";
import { Button } from "@nech/ui";
import * as React from "react";
import { Choice, TextField } from "../workspace-chrome";
import { isValidSourceInput, type Source } from "./knowledge-model";

export function SourceList({
  sources,
}: {
  readonly sources: readonly MemorySourceViewDto[];
}): React.JSX.Element {
  return (
    <ul className="space-y-1 text-sm">
      {sources.map((source) => (
        <li key={source.index} className="break-all">
          {source.redacted
            ? "Source unavailable · " + source.reason
            : source.kind === "url"
              ? source.url
              : source.kind === "message"
                ? "Message " + source.messageId
                : source.kind === "knowledge_request"
                  ? "Knowledge request " + source.knowledgeRequestId
                  : source.filename + " · v" + source.versionNumber}
        </li>
      ))}
    </ul>
  );
}

export function nameSource(source: Source): string {
  switch (source.kind) {
    case "url":
      return source.url;
    case "message":
      return source.messageId;
    case "artefact_version":
      return source.artefactVersionId;
    case "knowledge_request":
      return source.knowledgeRequestId;
    default: {
      const unhandled: never = source;
      return unhandled;
    }
  }
}

export function SourceEditor({
  value,
  onChange,
  memory = false,
}: {
  readonly value: readonly Source[];
  readonly onChange: (next: readonly Source[]) => void;
  readonly memory?: boolean;
}): React.JSX.Element {
  const [kind, setKind] = React.useState("url");
  const [text, setText] = React.useState("");
  const raw = text.trim();
  const valid = isValidSourceInput(kind, raw);

  function add() {
    const source: Source =
      kind === "url"
        ? { kind, url: raw }
        : kind === "message"
          ? { kind, messageId: raw }
          : kind === "artefact_version"
            ? { kind, artefactVersionId: raw }
            : { kind: "knowledge_request", knowledgeRequestId: raw };
    onChange([...value, source]);
    setText("");
  }

  return (
    <fieldset className="space-y-2 rounded-md border border-edge p-3">
      <legend>Sources</legend>
      {value.map((item, index) => (
        <div className="flex flex-wrap items-center gap-2 text-sm" key={index}>
          <span className="break-all">{nameSource(item)}</span>
          <Button
            type="button"
            size="sm"
            className="max-sm:min-h-10"
            variant="ghost"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            Remove source {index + 1}
          </Button>
          {index > 0 ? (
            <Button
              type="button"
              size="sm"
              className="max-sm:min-h-10"
              variant="ghost"
              onClick={() =>
                onChange([
                  ...value.slice(0, index - 1),
                  item,
                  ...value.slice(index - 1, index),
                  ...value.slice(index + 1),
                ])
              }
            >
              Move up
            </Button>
          ) : null}
        </div>
      ))}
      <Choice
        label="Source type"
        value={kind}
        onChange={setKind}
        options={[
          { id: "url", label: "Web address" },
          { id: "message", label: "Message" },
          { id: "artefact_version", label: "File version" },
          ...(memory ? [{ id: "knowledge_request", label: "Question" }] : []),
        ]}
      />
      <TextField
        label={kind === "url" ? "Source URL" : "Source ID"}
        value={text}
        onChange={setText}
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="max-sm:min-h-10"
        disabled={!valid || value.length >= 20}
        onClick={add}
      >
        Add source
      </Button>
    </fieldset>
  );
}
