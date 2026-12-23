import {
  NECH_BRAND_NAME,
  NECH_MARK_PATH,
  NECH_MARK_SVG,
} from "@nech/contracts";

export function BrandMark() {
  return (
    <span className="mk-wordmark">
      <svg
        {...NECH_MARK_SVG}
        width={30}
        height={30}
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d={NECH_MARK_PATH} />
      </svg>
      {NECH_BRAND_NAME.toLowerCase()}
    </span>
  );
}
