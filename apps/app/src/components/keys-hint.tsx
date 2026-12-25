import type * as React from "react";

export function KeysHint(): React.JSX.Element {
  return (
    <p className="hidden text-xs text-ink-secondary lg:block">
      The keys A and D only go to a button. Then press Enter.
    </p>
  );
}
