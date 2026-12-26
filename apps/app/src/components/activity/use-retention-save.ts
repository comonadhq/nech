"use client";

import * as React from "react";
import {
  checkRetention,
  describeMoved,
  isStored,
  seeLatest,
  typeRetention,
  type RetentionDraft,
  type RetentionFacts,
  type RetentionValues,
  type RetentionWindow,
} from "../../lib/retention-change";
import { READY_AFTER_MS } from "../../lib/decision-guard";

export interface RetentionQuestion {
  readonly fields: readonly RetentionWindow[];
  readonly values: RetentionValues;
}

export interface RetentionSave {
  readonly question: RetentionQuestion | null;
  readonly isRunning: boolean;
  readonly mayStart: () => boolean;
  readonly close: () => void;
  readonly save: (mayDelete: boolean) => Promise<void>;
  readonly readText: (field: RetentionWindow) => string;
  readonly type: (field: RetentionWindow, text: string) => void;
}

const NOT_KNOWN =
  "Nech does not know if these numbers are saved. Check your connection, and save again.";

export function useRetentionSave({
  facts,
  isFresh,
  readAgain,
  send,
  onSaved,
}: {
  readonly facts: RetentionFacts;
  readonly isFresh: boolean;
  readonly readAgain: () => Promise<RetentionFacts>;
  readonly send: (values: RetentionValues) => Promise<unknown>;
  readonly onSaved: (words: string) => void;
}): RetentionSave {
  const [draft, setDraft] = React.useState<RetentionDraft>({});
  const [question, setQuestion] = React.useState<RetentionQuestion | null>(
    null,
  );
  const [isRunning, setIsRunning] = React.useState(false);
  const runsRef = React.useRef(false);
  const warnedAtMs = React.useRef(Number.NEGATIVE_INFINITY);

  async function store(values: RetentionValues): Promise<void> {
    try {
      await send(values);
    } catch (failure) {
      const latest = await readAgain().catch(() => {
        throw new Error(NOT_KNOWN);
      });
      if (!isStored(values, latest)) throw failure;
    }
    onSaved("Retention saved.");
    await readAgain().then(
      () => setDraft({}),
      () => undefined,
    );
  }

  async function check(mayDelete: boolean): Promise<void> {
    const latest = await readAgain();
    const result = checkRetention(draft, latest);
    switch (result.kind) {
      case "invalid":
        throw new Error("Invalid retention window: " + result.field);
      case "moved":
        warnedAtMs.current = performance.now();
        setDraft(seeLatest(draft, latest));
        throw new Error(describeMoved(result.fields, draft, latest));
      case "same":
        setDraft({});
        onSaved("Nech has these numbers already.");
        return;
      case "shorter":
        if (mayDelete) await store(result.values);
        else setQuestion({ fields: result.fields, values: result.values });
        return;
      case "ready":
        await store(result.values);
        return;
      default: {
        const unhandled: never = result;
        return unhandled;
      }
    }
  }

  return {
    question,
    isRunning,
    mayStart: () => performance.now() - warnedAtMs.current >= READY_AFTER_MS,
    close: () => setQuestion(null),
    save: async (mayDelete) => {
      if (runsRef.current) return;
      runsRef.current = true;
      setIsRunning(true);
      try {
        await check(mayDelete);
      } finally {
        runsRef.current = false;
        setIsRunning(false);
        if (mayDelete) setQuestion(null);
      }
    },
    readText: (field) => draft[field]?.text ?? String(facts[field]),
    type: (field, text) =>
      setDraft(typeRetention(draft, facts, field, text, isFresh)),
  };
}
