import type { SVGProps } from "react";
import type { CordCanvas } from "./rope";

export type SvgShape = Pick<
  SVGProps<SVGPathElement>,
  | "d"
  | "fill"
  | "opacity"
  | "stroke"
  | "strokeDasharray"
  | "strokeLinecap"
  | "strokeLinejoin"
  | "strokeWidth"
  | "transform"
>;

export interface SvgPen extends CordCanvas {
  readonly shapes: readonly SvgShape[];
}

function round(value: number): number {
  return Number(value.toFixed(2));
}

function roundedBox(
  left: number,
  top: number,
  width: number,
  height: number,
  radius: number,
): string {
  const across = round(width - 2 * radius);
  const down = round(height - 2 * radius);
  const corner = (x: number, y: number) =>
    `a${round(radius)} ${round(radius)} 0 0 1 ${round(x)} ${round(y)}`;
  return [
    `M${round(left + radius)} ${round(top)}h${across}`,
    corner(radius, radius),
    `v${down}`,
    corner(-radius, radius),
    `h${-across}`,
    corner(-radius, -radius),
    `v${-down}`,
    corner(radius, -radius),
    "z",
  ].join("");
}

export function createSvgPen(): SvgPen {
  const shapes: SvgShape[] = [];
  const saved: (() => void)[] = [];
  let path = "";
  let dash: readonly number[] = [];
  let transform = "";

  const push = (shape: SvgShape) =>
    shapes.push({ ...shape, opacity: pen.globalAlpha, transform });
  const write = (command: string, ...values: readonly number[]) => {
    path += command + values.map(round).join(" ");
  };

  const pen: SvgPen = {
    shapes,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    globalAlpha: 1,
    lineCap: "butt",
    lineJoin: "miter",
    lineWidth: 1,
    save() {
      const { shapes: _drawn, ...settings } = pen;
      const before = { dash, transform };
      saved.push(() => {
        Object.assign(pen, settings);
        ({ dash, transform } = before);
      });
    },
    restore() {
      saved.pop()?.();
    },
    translate(x, y) {
      transform += `translate(${round(x)} ${round(y)})`;
    },
    rotate(angle) {
      transform += `rotate(${round((angle * 180) / Math.PI)})`;
    },
    setLineDash(segments) {
      dash = [...segments];
    },
    beginPath() {
      path = "";
    },
    moveTo(x, y) {
      write("M", x, y);
    },
    lineTo(x, y) {
      write("L", x, y);
    },
    quadraticCurveTo(controlX, controlY, x, y) {
      write("Q", controlX, controlY, x, y);
    },
    roundRect(left, top, width, height, radius: number) {
      path += roundedBox(left, top, width, height, radius);
    },
    fillRect(left, top, width, height) {
      push({
        d: roundedBox(left, top, width, height, 0),
        fill: String(pen.fillStyle),
      });
    },
    fill() {
      push({ d: path, fill: String(pen.fillStyle) });
    },
    stroke() {
      push({
        d: path,
        fill: "none",
        stroke: String(pen.strokeStyle),
        strokeWidth: round(pen.lineWidth),
        strokeLinecap: pen.lineCap,
        strokeLinejoin: pen.lineJoin,
        ...(dash.length > 0 && {
          strokeDasharray: dash.map(round).join(" "),
        }),
      });
    },
  };
  return pen;
}
