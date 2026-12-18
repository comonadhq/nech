"use client";

import {
  createOverlays,
  OverlayHost as UiOverlayHost,
  overlays,
  type OverlayEntry,
  type OverlayHostProps,
  type Overlays,
} from "@ui-sdk/react/overlays";
import type * as React from "react";

export {
  createOverlays,
  overlays,
  type OverlayEntry,
  type OverlayHostProps,
  type Overlays,
};

export function OverlayHost(props: OverlayHostProps): React.JSX.Element {
  return <>{UiOverlayHost(props)}</>;
}
