import { removeHiddenCharacters } from "@nech/contracts";
import { APP_UPLOAD_MAX_BYTES } from "./file-words";
import { jpegReasonOf, refusalAsItIs, type NamedFile } from "./shown-picture";

export const MESSAGE_FILES_MAX = 10;
const NAME_MAX_CHARACTERS = 255;
const EMPTY_FILE_WORDS = "This file is empty";
export const CHOOSE_AGAIN = "Choose it again, because the page was closed";

export interface ChosenFile {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly refusal: string | null;
  readonly library?: LibraryTexts | undefined;
}

export interface LibraryTexts {
  readonly title: string;
  readonly description: string;
}

export interface FilesToAdd {
  readonly chosen: readonly ChosenFile[];
  readonly storedCount: number;
  readonly added: readonly File[];
  readonly isPasted: boolean;
  readonly now: Date;
  readonly newId: () => string;
}

export interface AddedFiles {
  readonly files: readonly ChosenFile[];
  readonly leftOutCount: number;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function pastedName(ending: string, now: Date): string {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(twoDigits)
    .join("-");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(twoDigits)
    .join(".");
  return `Pasted picture ${day} ${time}${ending}`;
}

function nameOf(file: File, isPasted: boolean, now: Date): string {
  const name = removeHiddenCharacters(file.name)
    .replace(/[\\/]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  const nameOfBrowser = /^image(\.[a-z]+)$/i.exec(name);
  if (isPasted && nameOfBrowser?.[1] !== undefined)
    return pastedName(nameOfBrowser[1], now);
  return name === "" || /^\.+$/.test(name)
    ? "file"
    : [...name].slice(-NAME_MAX_CHARACTERS).join("");
}

function refusalOf(chosen: NamedFile): string | null {
  if (chosen.file.size === 0) return EMPTY_FILE_WORDS;
  return jpegReasonOf(chosen) === null ? refusalAsItIs(chosen) : null;
}

export function chooseForLibrary(file: File, id: string): ChosenFile {
  const name = nameOf(file, false, new Date(0));
  const refusal =
    file.size === 0 ? EMPTY_FILE_WORDS : refusalAsItIs({ file, name });
  return { id, file, name, refusal, library: { title: "", description: "" } };
}

export function needsOpenApp(files: readonly ChosenFile[]): boolean {
  return files.some(({ file }) => file.size > APP_UPLOAD_MAX_BYTES);
}

export function refuseUnreadable(
  files: readonly ChosenFile[],
  id: string,
): readonly ChosenFile[] {
  return files.map((item) =>
    item.id === id ? { ...item, refusal: refusalAsItIs(item) } : item,
  );
}

export function filesToSend(
  chosen: readonly ChosenFile[],
): readonly ChosenFile[] {
  return chosen.filter((item) => item.refusal === null);
}

export function addFiles({
  chosen,
  storedCount,
  added,
  isPasted,
  now,
  newId,
}: FilesToAdd): AddedFiles {
  const files = [...chosen];
  let room = MESSAGE_FILES_MAX - storedCount - filesToSend(chosen).length;
  let leftOutCount = 0;
  for (const file of added) {
    const name = nameOf(file, isPasted, now);
    const refusal = refusalOf({ file, name });
    const hasPlace =
      refusal === null ? room > 0 : files.length < 2 * MESSAGE_FILES_MAX;
    if (!hasPlace) {
      leftOutCount += 1;
      continue;
    }
    if (refusal === null) room -= 1;
    const asked = files.findIndex(
      (item) => item.refusal === CHOOSE_AGAIN && item.name === name,
    );
    if (asked >= 0) files.splice(asked, 1);
    files.push({
      id: newId(),
      file,
      name,
      refusal,
    });
  }
  return { files, leftOutCount };
}

export function tooManyFilesWords(count: number): string | null {
  const over = count - MESSAGE_FILES_MAX;
  if (over <= 0) return null;
  return `One message takes ${MESSAGE_FILES_MAX} files. Take ${over === 1 ? "one" : over} away first.`;
}

export function leftOutWords(count: number): string {
  return `One message takes ${MESSAGE_FILES_MAX} files. ${
    count === 1 ? "1 file is" : `${count} files are`
  } not here.`;
}

export function addedWords(
  before: readonly ChosenFile[],
  { files, leftOutCount }: AddedFiles,
): string {
  const known = new Set(before.map(({ id }) => id));
  const added = files.filter(({ id }) => !known.has(id));
  const taken = filesToSend(added).length;
  return [
    ...(taken === 0
      ? []
      : [`${taken === 1 ? "1 file" : `${taken} files`} added.`]),
    ...added.flatMap(({ name, refusal }) =>
      refusal === null ? [] : [`${name} is not added. ${refusal}.`],
    ),
    ...(leftOutCount === 0 ? [] : [leftOutWords(leftOutCount)]),
  ].join(" ");
}
