"use client";

import * as React from "react";
import { firstPlaceScript, type FirstPlace } from "../../lib/first-place";

const subscribeNever = (): (() => void) => () => undefined;

export function FirstPlaceScript({
  place,
}: {
  readonly place: FirstPlace;
}): React.JSX.Element | null {
  const isFromServer = React.useSyncExternalStore(
    subscribeNever,
    () => false,
    () => true,
  );
  const script = isFromServer ? firstPlaceScript(place) : null;
  return script === null ? null : (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}
