import type * as React from "react";

export function KeysHint({
  first,
  hasDecline,
}: {
  readonly first: string | null;
  readonly hasDecline: boolean;
}): React.JSX.Element | null {
  const ways = [
    ...(first === null ? [] : [`A to go to "${first}"`]),
    ...(hasDecline ? ['D to go to "Decline"'] : []),
  ];
  return ways.length === 0 ? null : (
    <p className="hidden text-xs text-ink-secondary lg:block">
      Press {ways.join(", or ")}. Then press Enter.
    </p>
  );
}
