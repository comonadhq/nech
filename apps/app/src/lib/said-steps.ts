import type { FileProgress } from "./file-sending";

function partOf(state: FileProgress): string | null {
  switch (state.kind) {
    case "uploading":
      if (state.percent === null) return null;
      return state.isAgain ? "again" : "first";
    case "waiting":
    case "no-connection":
    case "saving":
      return state.kind;
    case "checking":
    case "ready":
    case "failed":
      return null;
  }
}

export function saidStep(
  name: string,
  before: FileProgress,
  now: FileProgress,
  isTouch: boolean,
): string | null {
  const part = partOf(now);
  if (part === null || part === partOf(before)) return null;
  switch (part) {
    case "first":
      return isTouch
        ? `${name} is on its way. Keep the app open until the message is out.`
        : `${name} is on its way.`;
    case "again":
      return `${name} starts again.`;
    case "no-connection":
      return `${name} waits for your connection.`;
    case "saving":
      return `Nech saves ${name}.`;
    default:
      return partOf(before) === null ? null : `${name} waits.`;
  }
}
