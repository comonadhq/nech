import { NECH_BRAND_NAME, NECH_ICON_SVG_PATH } from "@nech/contracts";
import type * as React from "react";

export function BrandIcon({
  size,
}: {
  readonly size: number;
}): React.JSX.Element {
  return (
    <img
      src={NECH_ICON_SVG_PATH}
      alt=""
      width={size}
      height={size}
      className="shrink-0"
    />
  );
}

export function BrandLockup(): React.JSX.Element {
  return (
    <p className="flex items-center gap-2.5 text-base font-semibold text-ink">
      <BrandIcon size={28} />
      {NECH_BRAND_NAME}
    </p>
  );
}
