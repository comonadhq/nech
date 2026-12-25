"use client";

import { Button } from "@nech/ui";
import * as React from "react";
import { findLimitProblem } from "../../lib/item-actions";
import { usePressCheck } from "../use-press-check";
import { MAX_NOTE } from "./approval-decision";

export function ApprovalQuestion({
  note,
  noteRef,
  canPress,
  onAsk,
}: {
  readonly note: string;
  readonly noteRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly canPress: boolean;
  readonly onAsk: () => void;
}): React.JSX.Element {
  const hintId = React.useId();
  const press = usePressCheck(true);
  const { setHint } = press;
  React.useEffect(() => setHint(null), [note, setHint]);

  function ask(event: { readonly detail: number }) {
    if (!press.isMeant(event)) return;
    const problem =
      note.trim() === ""
        ? "Write your question first."
        : findLimitProblem(note, MAX_NOTE);
    if (problem === null) {
      onAsk();
      return;
    }
    press.setHint(problem);
    noteRef.current?.focus();
  }

  return (
    <div ref={press.placeRef} className="flex flex-wrap items-center gap-3">
      <Button
        size="lg"
        variant="secondary"
        aria-describedby={hintId}
        disabled={!canPress}
        onClick={ask}
      >
        Ask a question
      </Button>
      <p
        ref={press.readinessRef}
        id={hintId}
        tabIndex={-1}
        aria-live="polite"
        data-testid="question-readiness"
        className="min-w-0 text-xs text-ink-secondary"
      >
        {press.hint}
      </p>
    </div>
  );
}
