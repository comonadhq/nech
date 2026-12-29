import { chatKey, type ChatScope } from "./chat-memory";
import type { ChosenFile } from "./chosen-files";

export interface UnretakenFileNote {
  readonly files: ReadonlyMap<string, string>;
  readonly title: string;
  readonly description: string;
}

export function fileNoteId(scope: ChatScope): string {
  return `unretaken:${chatKey(scope)}`;
}

const list = new Intl.ListFormat("en", { type: "conjunction" });

export function addUnretakenFile(
  open: UnretakenFileNote | undefined,
  label: string,
  { id, name }: Pick<ChosenFile, "id" | "name">,
): UnretakenFileNote {
  if (open?.files.has(id)) return open;
  const files = new Map(open?.files).set(id, name);
  const counts = new Map<string, number>();
  for (const filename of files.values())
    counts.set(filename, (counts.get(filename) ?? 0) + 1);
  const names = Array.from(counts, ([filename, count]) =>
    count === 1 ? filename : `${count} files named ${filename}`,
  );
  const pronoun = files.size === 1 ? "it" : "them";
  return {
    files,
    title: `${list.format(names)} can still be in ${label}`,
    description: `Nech could not take ${pronoun} back. While you are in the chat, you can revoke ${pronoun} in the Library. A workspace admin in the chat can do it too.`,
  };
}
