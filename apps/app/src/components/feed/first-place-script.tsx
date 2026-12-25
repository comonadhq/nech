"use client";

import * as React from "react";
import { firstPlaceScript, type FirstPlace } from "../../lib/first-place";
import { FOLDED_TEXT } from "../rich-message/collapsible-message-body";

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
  return isFromServer ? (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: firstPlaceScript(place, FOLDED_TEXT) }}
    />
  ) : null;
}
