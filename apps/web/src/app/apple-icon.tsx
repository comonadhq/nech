import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        height: "100%",
        background: "#2a4bf0",
      }}
    >
      <svg
        viewBox="0 0 32 32"
        width={116}
        height={116}
        fill="none"
        stroke="#ffffff"
        strokeWidth={5.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 26V9.5C6 5 11 4.5 13 8l6 16c2 3.5 7 3 7-1.5V6" />
      </svg>
    </div>,
    size,
  );
}
