"use client";

import { onFirstUse } from "./first-use";
import {
  REFERENCE_ROW_CLASS,
  ReferenceRow,
  type ReferenceEntry,
} from "./reference-row";

function StillEntries({
  entries,
}: {
  readonly entries: readonly ReferenceEntry[];
}) {
  return entries.map(({ id, label, name, access }) => (
    <div key={label} id={id} className="border-b border-edge">
      <div
        className={`w-full items-center text-left text-sm font-medium ${REFERENCE_ROW_CLASS}`}
      >
        <ReferenceRow name={name} access={access} />
      </div>
    </div>
  ));
}

export const ReferenceDirectory = onFirstUse(
  async () => (await import("./reference-entries")).ReferenceEntries,
  StillEntries,
);
