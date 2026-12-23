import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  getShareImage,
  NECH_BRAND_NAME,
  NECH_MARK_CORD_COLOR,
  NECH_MARK_PATH,
  NECH_MARK_SVG,
  NECH_MARK_TILE_COLOR,
  SHARE_IMAGE_SIZE,
  type ShareImageId,
} from "@nech/contracts";
import { ImageResponse } from "next/og";
import { drawShareScene } from "./share-scenes";

const DISPLAY_FONT_FILE =
  "../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-600-normal.woff";

export function ShareImagePicture({ id }: { readonly id: ShareImageId }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "56px 64px 60px",
        background: NECH_MARK_TILE_COLOR,
        color: NECH_MARK_CORD_COLOR,
        fontFamily: "Familjen Grotesk",
      }}
    >
      <svg
        {...SHARE_IMAGE_SIZE}
        viewBox={`0 0 ${SHARE_IMAGE_SIZE.width} ${SHARE_IMAGE_SIZE.height}`}
        style={{ position: "absolute", top: 0, left: 0 }}
      >
        {drawShareScene(id)}
      </svg>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          fontSize: 46,
          letterSpacing: "-0.04em",
          lineHeight: 1,
        }}
      >
        <svg
          {...NECH_MARK_SVG}
          width={54}
          height={54}
          stroke={NECH_MARK_CORD_COLOR}
        >
          <path d={NECH_MARK_PATH} />
        </svg>
        {NECH_BRAND_NAME.toLowerCase()}
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          fontSize: 96,
          letterSpacing: "-0.045em",
          lineHeight: 0.96,
        }}
      >
        {getShareImage(id).lines.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
    </div>
  );
}

export async function renderShareImage(id: ShareImageId): Promise<Response> {
  const displayFont = await readFile(join(process.cwd(), DISPLAY_FONT_FILE));
  return new ImageResponse(<ShareImagePicture id={id} />, {
    ...SHARE_IMAGE_SIZE,
    headers: { "cache-control": "public, max-age=86400" },
    fonts: [
      {
        name: "Familjen Grotesk",
        data: displayFont,
        style: "normal",
        weight: 600,
      },
    ],
  });
}
