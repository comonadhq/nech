export type FileSign =
  | "picture"
  | "film"
  | "sound"
  | "document"
  | "table"
  | "slides"
  | "archive"
  | "other";

export interface FileKind {
  readonly sign: FileSign;
  readonly words: string;
}

const PICTURE: FileKind = { sign: "picture", words: "Picture" };
const FILM: FileKind = { sign: "film", words: "Film" };
const SOUND: FileKind = { sign: "sound", words: "Sound" };
const PDF: FileKind = { sign: "document", words: "PDF" };
const DOCUMENT: FileKind = { sign: "document", words: "Document" };
const TEXT: FileKind = { sign: "document", words: "Text" };
const SPREADSHEET: FileKind = { sign: "table", words: "Spreadsheet" };
const SLIDES: FileKind = { sign: "slides", words: "Slides" };
const ZIP: FileKind = { sign: "archive", words: "ZIP file" };
const PACKED: FileKind = { sign: "archive", words: "Packed file" };
const FILE: FileKind = { sign: "other", words: "File" };

const KIND_BY_TYPE: ReadonlyMap<string, FileKind> = new Map([
  ["application/pdf", PDF],
  ["text/csv", SPREADSHEET],
  ["text/markdown", TEXT],
  ["text/html", { sign: "document", words: "Web page" }],
  ["application/gzip", PACKED],
]);

const KIND_BY_ENDING: ReadonlyMap<string, FileKind> = new Map([
  ["doc", DOCUMENT],
  ["docx", DOCUMENT],
  ["odt", DOCUMENT],
  ["pages", DOCUMENT],
  ["rtf", DOCUMENT],
  ["csv", SPREADSHEET],
  ["xls", SPREADSHEET],
  ["xlsm", SPREADSHEET],
  ["xlsx", SPREADSHEET],
  ["ods", SPREADSHEET],
  ["numbers", SPREADSHEET],
  ["ppt", SLIDES],
  ["pptx", SLIDES],
  ["odp", SLIDES],
  ["key", SLIDES],
  ["7z", PACKED],
  ["rar", PACKED],
]);

const KIND_WITHOUT_ENDING: ReadonlyMap<string, FileKind> = new Map([
  ["application/zip", ZIP],
  ["text/plain", TEXT],
]);

function endingOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

export function fileKindOf(file: {
  readonly filename: string;
  readonly detectedMimeType: string;
}): FileKind {
  const { detectedMimeType: type } = file;
  if (type.startsWith("image/")) return PICTURE;
  if (type.startsWith("video/")) return FILM;
  if (type.startsWith("audio/")) return SOUND;
  return (
    KIND_BY_TYPE.get(type) ??
    KIND_BY_ENDING.get(endingOf(file.filename)) ??
    KIND_WITHOUT_ENDING.get(type) ??
    FILE
  );
}
