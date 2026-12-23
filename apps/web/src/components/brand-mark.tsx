import { NECH_BRAND_NAME } from "@nech/contracts";

export function BrandMark() {
  return (
    <span className="mk-wordmark">
      <svg
        viewBox="0 0 32 32"
        width={30}
        height={30}
        fill="none"
        stroke="currentColor"
        strokeWidth={5.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 26V9.5C6 5 11 4.5 13 8l6 16c2 3.5 7 3 7-1.5V6" />
      </svg>
      {NECH_BRAND_NAME.toLowerCase()}
    </span>
  );
}
