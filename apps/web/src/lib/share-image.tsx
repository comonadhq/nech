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
import type { ReactElement, ReactNode } from "react";
import { pageShare, type InnerDocument } from "./public-page/page-share";
import { drawPageScene, drawShareScene } from "./share-scenes";

const DISPLAY_FONT_FILE =
  "../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-600-normal.woff";

function SharePicture({
  scene,
  kind,
  children,
}: {
  readonly scene: ReactNode;
  readonly kind?: string;
  readonly children: ReactNode;
}) {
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
        {scene}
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
        {kind === undefined ? null : (
          <div style={{ display: "flex", gap: 14, paddingLeft: 4 }}>
            <div style={{ opacity: 0.6 }}>/</div>
            <div>{kind}</div>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

export function ShareImagePicture({ id }: { readonly id: ShareImageId }) {
  return (
    <SharePicture scene={drawShareScene(id)}>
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
    </SharePicture>
  );
}

const WIDE_TITLE_SIZES = [
  { characters: 20, fontSize: 120 },
  { characters: 44, fontSize: 104 },
  { characters: 64, fontSize: 92 },
] as const;
const LONGEST_TITLE_SIZE = 80;
const REFERENCE_TITLE_SIZE = 104;
const NO_BREAK_SPACE = "\u00a0";

function titleBox({ family, title }: InnerDocument) {
  if (family === "guide") return { maxWidth: 660, fontSize: 84 };
  if (family === "reference")
    return { maxWidth: 1072, fontSize: REFERENCE_TITLE_SIZE };
  const step = WIDE_TITLE_SIZES.find(
    ({ characters }) => title.length <= characters,
  );
  return { maxWidth: 1072, fontSize: step?.fontSize ?? LONGEST_TITLE_SIZE };
}

function titleWords({ family, title, label }: InnerDocument): string {
  return family === "guide"
    ? title.replace(label, label.replaceAll(" ", NO_BREAK_SPACE))
    : title;
}

export function PageSharePicture({
  document,
}: {
  readonly document: InnerDocument;
}) {
  const { kind, scene } = pageShare(document);
  return (
    <SharePicture scene={drawPageScene(scene)} kind={kind}>
      <div
        style={{
          ...titleBox(document),
          letterSpacing: "-0.045em",
          lineHeight: 1,
          textWrap: "balance",
        }}
      >
        {titleWords(document)}
      </div>
    </SharePicture>
  );
}

async function renderPicture(picture: ReactElement): Promise<Response> {
  const displayFont = await readFile(join(process.cwd(), DISPLAY_FONT_FILE));
  return new ImageResponse(picture, {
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

export function renderShareImage(id: ShareImageId): Promise<Response> {
  return renderPicture(<ShareImagePicture id={id} />);
}

export function renderPageShareImage(
  document: InnerDocument,
): Promise<Response> {
  return renderPicture(<PageSharePicture document={document} />);
}
