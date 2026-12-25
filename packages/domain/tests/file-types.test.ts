import { describe, expect, test } from "bun:test";
import {
  detectMimeFromBytes,
  isDeclaredMimeCompatible,
  scanBytesWithLocalScanner,
} from "../src/artefacts";

const text = (value: string) => Buffer.from(value, "utf8");
const boxed = (brand: string, ...more: readonly string[]) => {
  const brands = Buffer.from([brand, "\0\0\0\0", ...more].join(""), "latin1");
  const size = Buffer.alloc(4);
  size.writeUInt32BE(brands.length + 8);
  return Buffer.concat([size, Buffer.from("ftyp", "latin1"), brands]);
};

const OLD_WORD_FILE = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00,
]);
const ZIP_START = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const GZIP_START = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00]);
const PDF_START = Buffer.from("%PDF-1.7\n\0", "latin1");
const PNG_START = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PRICE_LIST_IN_WINDOWS_1252 = Buffer.from(
  "chair;\u00a3240\r\ntable;\u00a3980\r\n",
  "latin1",
);
const PRICE_LIST_IN_UTF_16 = Buffer.from("\uFEFFchair\t240\r\n", "utf16le");

const scan = (declaredMimeType: string, bytes: Uint8Array) =>
  scanBytesWithLocalScanner({
    bytes,
    filename: "file",
    declaredMimeType,
    detectedMimeType: detectMimeFromBytes(bytes, declaredMimeType),
  });

describe("[control:files-unknown-type] A file that Nech does not know is not malware", () => {
  test.each([
    ["an iPhone photo", "image/heic", boxed("heic", "mif1", "heic")],
    ["an iPhone photo with the general brand", "image/heif", boxed("mif1")],
    ["an AVIF picture", "image/avif", boxed("avif", "mif1", "miaf")],
    ["a TIFF scan", "image/tiff", Buffer.from("II*\0\x08\0\0\0", "latin1")],
    [
      "a BMP picture",
      "image/bmp",
      Buffer.from("BM\x46\0\0\0\0\0\0\0\x36\0", "latin1"),
    ],
    ["an iPhone film", "video/quicktime", boxed("qt  ")],
    ["an MP4 film", "video/mp4", boxed("isom", "iso2", "mp41")],
    ["a voice memo", "audio/x-m4a", boxed("M4A ", "mp42")],
    ["a voice memo with the brand of a film", "audio/mp4", boxed("isom")],
    [
      "an MP3 with a title",
      "audio/mpeg",
      Buffer.from("ID3\x04\0\0\0\0\0\0", "latin1"),
    ],
    [
      "an MP3 with no title",
      "audio/mpeg",
      Buffer.from([0xff, 0xfb, 0x90, 0x64, 0]),
    ],
    ["an MP3 with no known start", "audio/mpeg", Buffer.from([0, 0, 0, 1])],
    [
      "a WAV recording",
      "audio/x-wav",
      Buffer.from("RIFF\x24\0\0\0WAVEfmt ", "latin1"),
    ],
    [
      "a Word file",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ZIP_START,
    ],
    [
      "an Excel file with macros",
      "application/vnd.ms-excel.sheet.macroenabled.12",
      ZIP_START,
    ],
    [
      "an OpenDocument text",
      "application/vnd.oasis.opendocument.text",
      ZIP_START,
    ],
    ["an EPUB book", "application/epub+zip", ZIP_START],
    ["an old Word file", "application/msword", OLD_WORD_FILE],
    ["an old Excel file", "application/vnd.ms-excel", OLD_WORD_FILE],
    [
      "a price list of Excel in Windows-1252",
      "text/csv",
      PRICE_LIST_IN_WINDOWS_1252,
    ],
    ["a price list in UTF-16", "text/csv", PRICE_LIST_IN_UTF_16],
    [
      "a calendar entry",
      "text/calendar",
      text("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"),
    ],
    ["a contact", "text/vcard", text("BEGIN:VCARD\r\nEND:VCARD\r\n")],
    ["a rich text", "application/rtf", text("{\\rtf1\\ansi Hello}")],
    ["a Python file", "text/x-python", text("print('hello')\n")],
    ["a style sheet", "text/css", text("body { color: red }\n")],
    ["a settings file", "application/yaml", text("shop: open\n")],
    [
      "a part of a web page",
      "text/html",
      text("<h1>Offer</h1><p>40 chairs</p>"),
    ],
    ["a JSON text with a fault", "application/json", text('{"a": 1,}')],
    [
      "a route of a walk",
      "application/gpx+xml",
      text('<?xml version="1.0"?><gpx/>'),
    ],
    ["a photo with the wrong ending", "image/jpeg", PNG_START],
    [
      "a photo with the old name of its type",
      "image/jpg",
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    ],
    ["a photo with a new brand", "image/heif", boxed("mif2", "mif1")],
    ["a raw photo of a camera", "image/x-canon-cr3", boxed("crx ")],
    [
      "a text about PDF files",
      "text/plain",
      text("A PDF starts with %PDF-1.7."),
    ],
    ["a JSON text about PDF files", "application/json", text('{"a":"%PDF-"}')],
    ["a table with the head ID3", "text/csv", text("ID3;Name\n1;Chair\n")],
    ["a text with ftyp inside", "text/plain", text("The ftyp box\n")],
    ["a Pages file of a Mac", "application/x-iwork-pages-sffpages", ZIP_START],
    ["a drawing of a painter", "image/openraster", ZIP_START],
    ["a model for a 3D printer", "model/3mf", ZIP_START],
    ["a packed folder of Linux", "application/x-compressed-tar", GZIP_START],
    ["a drawing of Illustrator", "application/illustrator", PDF_START],
    [
      "an old Excel table in XML",
      "application/vnd.ms-excel",
      text('<?xml version="1.0"?><Workbook/>'),
    ],
    [
      "a settings file of a Mac",
      "application/x-plist",
      text('<?xml version="1.0"?><plist/>'),
    ],
    ["a TypeScript file", "video/mp2t", text("export const price = 240\n")],
    ["an XHTML page", "application/xhtml+xml", text("<!DOCTYPE html><html/>")],
    [
      "a drawing in UTF-16",
      "image/svg+xml",
      Buffer.from("\uFEFF<svg/>", "utf16le"),
    ],
  ])("keeps %s", (_name, declared, bytes) => {
    expect(scan(declared, bytes)).toMatchObject({ kind: "clean" });
  });

  test("finds a PDF that has a few bytes before its first line", () => {
    const invoice = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf, 0x0d, 0x0a]),
      Buffer.from("%PDF-1.7\n\0", "latin1"),
    ]);
    expect(detectMimeFromBytes(invoice)).toBe("application/pdf");
  });

  test("Nech never takes a photo for a film", () => {
    expect(detectMimeFromBytes(boxed("avci", "mif1", "heic"))).toBe(
      "image/heic",
    );
    expect(detectMimeFromBytes(boxed("crx ", "isom"))).toBe(
      "image/x-canon-cr3",
    );
    expect(detectMimeFromBytes(boxed("new "))).toBe("application/octet-stream");
  });

  test.each([
    ["image/heic", boxed("heic")],
    ["image/heic", boxed("mif1", "heic")],
    ["image/avif", boxed("mif1", "avif")],
    ["video/quicktime", boxed("qt  ")],
    ["video/mp4", boxed("mp42")],
    ["audio/mp4", boxed("M4A ")],
    ["audio/mpeg", Buffer.from([0xff, 0xf3, 0x40, 0])],
    ["audio/wav", Buffer.from("RIFF\x24\0\0\0WAVE", "latin1")],
    ["image/tiff", Buffer.from("MM\0*\0\0\0\x08", "latin1")],
    ["application/octet-stream", PRICE_LIST_IN_UTF_16],
  ])("names %s from the content alone", (type, bytes) => {
    expect(detectMimeFromBytes(bytes)).toBe(type);
  });
});

describe("[control:files-hidden-content] Hidden content and programs stay out", () => {
  test.each([
    [
      "a script page as a photo",
      "image/png",
      text("<script>alert(1)</script>"),
    ],
    ["a script page as a text", "text/plain", text("<!doctype html><script/>")],
    ["an active drawing as a photo", "image/png", text("<svg onload='x()'/>")],
    [
      "an active drawing as data",
      "application/xml",
      text("<svg onload='x()'/>"),
    ],
    [
      "a web page as data",
      "application/rss+xml",
      text("<html><script/></html>"),
    ],
    ["a photo as a text", "text/plain", PNG_START],
    ["an archive as a photo", "image/jpeg", ZIP_START],
    ["an archive as a PDF", "application/pdf", ZIP_START],
    ["a text as a PDF", "application/pdf", text("hello")],
    ["unknown bytes as a PNG", "image/png", Buffer.from([1, 2, 3, 4])],
    ["a film as a photo", "image/jpeg", boxed("isom")],
    [
      "a program for Windows",
      "video/mp4",
      Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0]),
    ],
    [
      "a program for Linux",
      "application/msword",
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2]),
    ],
    [
      "an XHTML page as a text",
      "text/plain",
      text('<?xml version="1.0"?><html xmlns="x"><script/></html>'),
    ],
    [
      "an XHTML page as data",
      "application/rss+xml",
      text('<?xml version="1.0"?><html><script/></html>'),
    ],
    [
      "a song as a text",
      "text/plain",
      Buffer.from("ID3\x04\0\0\0\0\0\0", "latin1"),
    ],
  ])("refuses %s", (_name, declared, bytes) => {
    expect(scan(declared, bytes)).toMatchObject({ kind: "quarantined" });
  });

  test("a type with no sense agrees with nothing", () => {
    expect(isDeclaredMimeCompatible("no type", "text/plain")).toBe(false);
  });
});
