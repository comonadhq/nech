import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NECH_BRAND_NAME } from "@nech/contracts";
import { ImageResponse } from "next/og";
import {
  createRope,
  ropeToSvgPath,
  settleRope,
  shade,
  type CordStyle,
  type Point,
} from "../lib/rope";

const HEADLINE_LINES = [
  "Stop copy-pasting",
  "between your agents.",
  "And theirs.",
] as const;

export const alt = `${HEADLINE_LINES.join(" ")} Three cords cross a blue ground.`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const DISPLAY_FONT_FILE =
  "../../node_modules/@fontsource/familjen-grotesk/files/familjen-grotesk-latin-600-normal.woff";

interface ShareCord extends CordStyle {
  readonly start: Point;
  readonly end: Point;
  readonly length: number;
}

const SHARE_CORDS: readonly ShareCord[] = [
  {
    color: "#f3ae1b",
    width: 34,
    start: { x: 1240, y: 60 },
    end: { x: 640, y: 690 },
    length: 960,
  },
  {
    color: "#e8432e",
    width: 34,
    start: { x: 880, y: -40 },
    end: { x: 1240, y: 420 },
    length: 760,
  },
  {
    color: "#f3efe8",
    width: 34,
    start: { x: 1050, y: -40 },
    end: { x: 940, y: 690 },
    length: 800,
  },
];

function cordLayers({ color, width, start, end, length }: ShareCord) {
  const d = ropeToSvgPath(settleRope(createRope(start, end, length)));
  return [
    {
      d,
      transform: `translate(${width * 0.35} ${width * 0.95})`,
      stroke: "rgba(8,3,2,.22)",
      strokeWidth: width * 1.15,
    },
    { d, stroke: shade(color, -0.34), strokeWidth: width },
    { d, stroke: color, strokeWidth: width * 0.8 },
    {
      d,
      stroke: shade(color, -0.2),
      strokeWidth: width * 0.74,
      strokeDasharray: `${width * 0.1} ${width * 0.21}`,
    },
    {
      d,
      transform: `translate(${width * -0.1} ${width * -0.16})`,
      stroke: shade(color, 0.42),
      strokeWidth: width * 0.12,
      strokeDasharray: `${width * 0.17} ${width * 0.14}`,
    },
  ];
}

export default async function ShareImage() {
  const displayFont = await readFile(join(process.cwd(), DISPLAY_FONT_FILE));
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "56px 64px 60px",
        background: "#2a4bf0",
        color: "#ffffff",
        fontFamily: "Familjen Grotesk",
      }}
    >
      <svg
        viewBox={`0 0 ${size.width} ${size.height}`}
        width={size.width}
        height={size.height}
        fill="none"
        strokeLinejoin="round"
        style={{ position: "absolute", top: 0, left: 0 }}
      >
        {SHARE_CORDS.flatMap(cordLayers).map((layer) => (
          <path key={`${layer.stroke} ${layer.d}`} {...layer} />
        ))}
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
          viewBox="0 0 32 32"
          width={54}
          height={54}
          fill="none"
          stroke="#ffffff"
          strokeWidth={5.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 26V9.5C6 5 11 4.5 13 8l6 16c2 3.5 7 3 7-1.5V6" />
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
        {HEADLINE_LINES.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
    </div>,
    {
      ...size,
      fonts: [
        {
          name: "Familjen Grotesk",
          data: displayFont,
          style: "normal",
          weight: 600,
        },
      ],
    },
  );
}
