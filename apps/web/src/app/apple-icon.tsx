import {
  NECH_MARK_CORD_COLOR,
  NECH_MARK_PATH,
  NECH_MARK_SVG,
  NECH_MARK_TILE_COLOR,
} from "@nech/contracts";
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
        background: NECH_MARK_TILE_COLOR,
      }}
    >
      <svg
        {...NECH_MARK_SVG}
        width={130}
        height={130}
        stroke={NECH_MARK_CORD_COLOR}
      >
        <path d={NECH_MARK_PATH} />
      </svg>
    </div>,
    size,
  );
}
