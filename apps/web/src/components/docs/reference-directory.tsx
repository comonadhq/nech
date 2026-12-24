"use client";

import { onFirstUse } from "./first-use";
import {
  REFERENCE_ITEM_CLASS,
  REFERENCE_ROW_CLASS,
  ReferenceRow,
  ReferenceSummary,
  type ReferenceItem,
} from "./reference-row";

interface ReferenceDirectoryProps {
  readonly entries: readonly ReferenceItem[];
}

function StillEntries({ entries }: ReferenceDirectoryProps) {
  return entries.map(({ id, summary, note: _note, ...row }) => (
    <div key={id} id={id} className={REFERENCE_ITEM_CLASS}>
      <div
        className={`w-full items-center text-left text-sm font-medium ${REFERENCE_ROW_CLASS}`}
      >
        <ReferenceRow {...row} />
      </div>
      <ReferenceSummary summary={summary} />
    </div>
  ));
}

function shownCode(id: string): string {
  return document.getElementById(id)?.querySelector("pre")?.textContent ?? "";
}

async function loadCodeOf(): Promise<(id: string) => string> {
  if (typeof window !== "undefined") return shownCode;
  return (await import("../../lib/public-page/reference-code")).writtenCode;
}

export const ReferenceDirectory = onFirstUse<ReferenceDirectoryProps>(
  async () => {
    const [{ ReferenceEntries }, codeOf] = await Promise.all([
      import("./reference-entries"),
      loadCodeOf(),
    ]);
    return function WorkingEntries({ entries }) {
      return <ReferenceEntries entries={entries} codeOf={codeOf} />;
    };
  },
  StillEntries,
);
