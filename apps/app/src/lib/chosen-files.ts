import { removeHiddenCharacters } from "@nech/contracts";
import { APP_UPLOAD_MAX_BYTES, fileSizeWords } from "./file-words";

export const MESSAGE_FILES_MAX = 10;
const NAME_MAX_CHARACTERS = 255;

export interface ChosenFile {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly refusal: string | null;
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

function refusalOf(file: File): string | null {
  if (file.size === 0) return "This file is empty";
  return file.size > APP_UPLOAD_MAX_BYTES
    ? `${fileSizeWords(file.size)}. The limit is ${fileSizeWords(APP_UPLOAD_MAX_BYTES)}`
    : null;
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
    const refusal = refusalOf(file);
    const hasPlace =
      refusal === null ? room > 0 : files.length < 2 * MESSAGE_FILES_MAX;
    if (!hasPlace) {
      leftOutCount += 1;
      continue;
    }
    if (refusal === null) room -= 1;
    files.push({
      id: newId(),
      file,
      name: nameOf(file, isPasted, now),
      refusal,
    });
  }
  return { files, leftOutCount };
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
