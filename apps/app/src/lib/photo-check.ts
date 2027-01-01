import { photoLocationInFile, photoLocationProblem } from "@nech/contracts";
import { CHAT_FILE_MAX_BYTES, limitWords } from "./file-words";

export type PhotoCheck =
  | { readonly kind: "chosen"; readonly original: boolean }
  | { readonly kind: "refused"; readonly reason: string };

export const CHANGED_FILE = {
  kind: "refused",
  reason: "This file changed after you chose it. Add it again",
} as const;

export async function isReadable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

const checks = new WeakMap<File, Promise<PhotoCheck>>();

async function inspect(file: File): Promise<PhotoCheck> {
  const answer = await photoLocationInFile(file);
  if (answer === "unreadable" && !(await isReadable(file))) return CHANGED_FILE;
  const reason = photoLocationProblem(answer);
  if (reason !== null) return { kind: "refused", reason };
  if (answer === "none" && file.size > CHAT_FILE_MAX_BYTES)
    return { kind: "refused", reason: limitWords(file.size) };
  return { kind: "chosen", original: answer === "none" };
}

export function checkPhoto(file: File): Promise<PhotoCheck> {
  const previous = checks.get(file);
  if (previous !== undefined) return previous;
  const result = inspect(file).catch(() => CHANGED_FILE);
  checks.set(file, result);
  return result;
}
