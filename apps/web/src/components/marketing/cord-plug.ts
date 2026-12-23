import {
  pointAt,
  shade,
  type CordCanvas,
  type CordStyle,
  type Rope,
} from "../../lib/rope";

export const BRASS = "#d9b05c";

const NECK_SHARE = 1 / 24;
export const PLUG_EDGE = {
  left: -2.7,
  top: -0.85,
  length: 2.8,
  height: 1.7,
  radius: 0.45,
};
export const PLUG_BODY = {
  left: -2.6,
  top: -0.72,
  length: 2.6,
  height: 1.2,
  radius: 0.4,
};

export function drawPlug(
  canvas: CordCanvas,
  rope: Rope,
  { color, width }: CordStyle,
  lead = 0,
): void {
  const tip = pointAt(rope, 1);
  const neck = pointAt(rope, 1 - (1 + 2 * lead) * NECK_SHARE);
  const fillShell = (fill: string, box: typeof PLUG_BODY) => {
    canvas.fillStyle = fill;
    canvas.beginPath();
    canvas.roundRect(
      box.left * width,
      box.top * width,
      box.length * width,
      box.height * width,
      box.radius * width,
    );
    canvas.fill();
  };
  canvas.save();
  canvas.translate(tip.x, tip.y);
  canvas.rotate(Math.atan2(tip.y - neck.y, tip.x - neck.x));
  canvas.translate(PLUG_BODY.length * 0.5 * width * lead, 0);
  canvas.fillStyle = BRASS;
  canvas.fillRect(-2, width * -0.26, width * 0.9, width * 0.52);
  fillShell(shade(color, -0.42), PLUG_EDGE);
  fillShell(color, PLUG_BODY);
  canvas.restore();
}
