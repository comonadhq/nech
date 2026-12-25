"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AssistantLinks } from "../lib/public-page/page-prompt";
import { onFirstUse } from "./docs/first-use";

const READ_LIMIT_MS = 10_000;
const SLOW_AFTER_MS = 300;
const COPIED_MS = 2_400;

export type CopyAnswer = "reading" | "copied" | "failed" | undefined;

type TextOf = (markdown: string) => string;

export type CopyPage = (textOf?: TextOf) => Promise<void>;

export interface PageActionsProps {
  readonly markdown: string;
  readonly assistants: AssistantLinks | null;
}

async function readPage(address: string): Promise<string> {
  const answer = await fetch(address, {
    signal: AbortSignal.timeout(READ_LIMIT_MS),
  });
  if (!answer.ok) throw new Error(address);
  return answer.text();
}

const asMarkdown: TextOf = (markdown) => markdown;

export function pageCopier(
  address: string,
  show: (answer: CopyAnswer) => void,
): CopyPage {
  let newest = 0;
  let reading: TextOf | undefined;
  return async (textOf = asMarkdown) => {
    if (textOf === reading) return;
    reading = textOf;
    const press = ++newest;
    const answer = (result?: CopyAnswer) => {
      if (press === newest) show(result);
    };
    answer();
    const slow = setTimeout(answer, SLOW_AFTER_MS, "reading");
    let result: CopyAnswer = "copied";
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": readPage(address).then((markdown) => {
            if (press !== newest) throw new Error("A later press copies");
            return new Blob([textOf(markdown)], { type: "text/plain" });
          }),
        }),
      ]);
    } catch {
      result = "failed";
    }
    clearTimeout(slow);
    if (press !== newest) return;
    reading = undefined;
    show(result);
    if (result === "copied") setTimeout(answer, COPIED_MS);
  };
}

const loadButtons = async () =>
  (await import("./page-actions-buttons")).PageActionsButtons;

const PageActionsButtons = onFirstUse<
  PageActionsProps & { readonly copy: CopyPage }
>(loadButtons, ({ markdown }) => <a href={markdown}>View as Markdown</a>);

const SPOKEN = {
  reading: "Copying",
  copied: "Copied",
  opening: "Opening the menu",
} as const;

export function PageActionsControl(page: PageActionsProps) {
  const [copyAnswer, setCopyAnswer] = useState<CopyAnswer>();
  const [menuAnswer, setMenuAnswer] = useState<"opening" | "failed">();
  const answer = menuAnswer ?? copyAnswer;
  const [copy] = useState((): CopyPage => {
    const copyPage = pageCopier(page.markdown, setCopyAnswer);
    return (textOf) => {
      setMenuAnswer(undefined);
      return copyPage(textOf);
    };
  });
  const region = useRef<HTMLDivElement>(null);
  const buttons = useMemo(
    () => <PageActionsButtons {...page} copy={copy} />,
    [page, copy],
  );

  useLayoutEffect(() => {
    const listening = new AbortController();
    window.addEventListener(
      "keydown",
      (event) => {
        const { key, repeat, target } = event;
        if (
          key !== " " ||
          !(target instanceof Element) ||
          !target.matches("[data-copy]")
        )
          return;
        event.preventDefault();
        if (!repeat) void copy();
      },
      { capture: true, signal: listening.signal },
    );
    window.addEventListener(
      "click",
      (event) => {
        const { target } = event;
        if (!(target instanceof Element) || !region.current?.contains(target))
          return;
        if (target.closest("[data-copy]")) {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          void copy();
          return;
        }
        const slow = setTimeout(setMenuAnswer, SLOW_AFTER_MS, "opening");
        loadButtons()
          .then(
            () => setMenuAnswer(undefined),
            () => setMenuAnswer("failed"),
          )
          .finally(() => clearTimeout(slow));
      },
      { capture: true, signal: listening.signal },
    );
    return () => listening.abort();
  }, [copy]);

  return (
    <>
      <div
        ref={region}
        className="page-copy group/copy"
        data-answer={answer}
        aria-busy={answer === "reading" || answer === "opening"}
      >
        {buttons}
      </div>
      <p aria-live="polite" className="page-copy-answer">
        {answer === undefined || answer === "failed" ? null : (
          <span className="sr-only">{SPOKEN[answer]}</span>
        )}
        {answer === "failed" ? (
          <>
            That did not work. <a href={page.markdown}>Open the Markdown</a> and
            copy the text there.
          </>
        ) : null}
      </p>
    </>
  );
}
