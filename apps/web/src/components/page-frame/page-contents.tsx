"use client";

import { useSyncExternalStore } from "react";
import { onFirstUse } from "../docs/first-use";
import { ContentsLinks, type ContentsEntry } from "./contents-links";
import { currentSection, type ReadingPlace } from "./current-section";

const PLACE_EVENTS = ["scroll", "resize", "hashchange"] as const;

function watchPlace(onChange: () => void): () => void {
  for (const event of PLACE_EVENTS)
    window.addEventListener(event, onChange, { passive: true });
  return () => {
    for (const event of PLACE_EVENTS)
      window.removeEventListener(event, onChange);
  };
}

function placeInPage(): ReadingPlace["place"] {
  if (window.scrollY <= 0) return "start";
  const { scrollHeight } = document.documentElement;
  return window.scrollY + window.innerHeight >= scrollHeight - 2
    ? "end"
    : "middle";
}

function sectionInView(entries: readonly ContentsEntry[]): string | undefined {
  return currentSection(
    entries.flatMap(({ id }) => {
      const top = document.getElementById(id)?.getBoundingClientRect().top;
      return top === undefined ? [] : [{ id, top }];
    }),
    { place: placeInPage(), hash: window.location.hash },
  );
}

const ClosedContents = onFirstUse(
  async () => (await import("./closed-contents")).ClosedContents,
  ContentsLinks,
);

function ScrolledContents({
  entries,
}: {
  readonly entries: readonly ContentsEntry[];
}) {
  const current = useSyncExternalStore(
    watchPlace,
    () => sectionInView(entries),
    () => entries[0]?.id,
  );
  return <ContentsLinks entries={entries} current={current} />;
}

export function PageContents({
  entries,
}: {
  readonly entries: readonly ContentsEntry[];
}) {
  return (
    <>
      <nav aria-label="On this page" className="page-contents-closed">
        <ClosedContents entries={entries} />
      </nav>
      <nav aria-label="On this page" className="page-contents">
        <p aria-hidden="true">On this page</p>
        <ScrolledContents entries={entries} />
      </nav>
    </>
  );
}
