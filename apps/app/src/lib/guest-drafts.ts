import type { FormSender } from "./form-send";

export interface GuestDraft {
  readonly text: string;
  readonly tickedVersionIds: readonly string[];
  readonly sender?: FormSender;
  readonly failed?: {
    readonly text: string;
    readonly tickedVersionIds: readonly string[];
    readonly notice: string;
    readonly retryFiles: readonly string[] | null;
  };
}

export const emptyDraft: GuestDraft = { text: "", tickedVersionIds: [] };
export type GuestDrafts = ReadonlyMap<string | null, GuestDraft>;

export function keepDraft(
  drafts: GuestDrafts,
  root: string | null,
  draft: GuestDraft,
): GuestDrafts {
  const next = new Map(drafts);
  if (draft.tickedVersionIds.length === 0 && draft.text.trim() === "") {
    if (draft.text === "") next.delete(root);
    else next.set(root, { ...emptyDraft, text: draft.text });
  } else next.set(root, draft);
  return next;
}

export function keptText(drafts: GuestDrafts): string {
  const main = drafts.get(null)?.text ?? "";
  const threads = Array.from(drafts, ([id, draft]) =>
    id === null ? "" : draft.text,
  ).filter((text) => text.trim() !== "");
  if (!threads.length) return main;
  if (main.trim() === "" && threads.length === 1) return threads[0] ?? "";
  return [
    ...(main.trim() !== "" ? ["Main chat\n" + main] : []),
    ...threads.map((text, i) => `Thread ${i + 1}\n${text}`),
  ].join("\n\n");
}
