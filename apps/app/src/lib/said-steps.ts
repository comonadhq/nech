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

export function openAppWords(until: string): string {
  return `Keep the app open until ${until}.`;
}

export function saidStep(
  name: string,
  before: FileProgress,
  now: FileProgress,
  openUntil: string | null,
): string | null {
  const part = partOf(now);
  if (part === null || part === partOf(before)) return null;
  switch (part) {
    case "first":
      return openUntil === null
        ? `${name} is on its way.`
        : `${name} is on its way. ${openAppWords(openUntil)}`;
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
