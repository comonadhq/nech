"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AssistantLinks } from "../lib/public-page/page-prompt";
import { onFirstUse } from "./docs/first-use";

const READ_LIMIT_MS = 10_000;
const COPIED_MS = 2_400;

export type CopyAnswer = "copied" | "failed" | undefined;

export type CopyPage = (textOf?: (markdown: string) => string) => Promise<void>;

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

export function pageCopier(
  address: string,
  show: (answer: CopyAnswer) => void,
): CopyPage {
  let newest = 0;
  return async (textOf = (markdown) => markdown) => {
    const press = ++newest;
    const answer = (result?: CopyAnswer) => {
      if (press === newest) show(result);
    };
    answer();
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": readPage(address).then(
            (markdown) => new Blob([textOf(markdown)], { type: "text/plain" }),
          ),
        }),
      ]);
      answer("copied");
      setTimeout(answer, COPIED_MS);
    } catch {
      answer("failed");
    }
  };
}

const loadButtons = async () =>
  (await import("./page-actions-buttons")).PageActionsButtons;

const PageActionsButtons = onFirstUse<
  PageActionsProps & { readonly copy: CopyPage }
>(loadButtons, ({ markdown }) => <a href={markdown}>View as Markdown</a>);

export function PageActionsControl(page: PageActionsProps) {
  const [answer, setAnswer] = useState<CopyAnswer>();
  const [copy] = useState(() => pageCopier(page.markdown, setAnswer));
  const region = useRef<HTMLDivElement>(null);
  const buttons = useMemo(
    () => <PageActionsButtons {...page} copy={copy} />,
    [page, copy],
  );

  useLayoutEffect(() => {
    const listening = new AbortController();
    window.addEventListener(
      "click",
      (event) => {
        const { target } = event;
        if (!(target instanceof Element) || !region.current?.contains(target))
          return;
        if (target.closest("[data-copy]")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void copy();
        } else loadButtons().catch(() => setAnswer("failed"));
      },
      { capture: true, signal: listening.signal },
    );
    return () => listening.abort();
  }, [copy]);

  return (
    <>
      <div ref={region} className="page-copy" data-answer={answer}>
        {buttons}
      </div>
      <p aria-live="polite" className="page-copy-answer">
        {answer === "copied" ? <span className="sr-only">Copied</span> : null}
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
