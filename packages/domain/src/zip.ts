import { constants, crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import type { Result } from "@nech/auth";

export const MAX_ZIP_ARCHIVE_BYTES = 104_857_600;
export const MAX_ZIP_ENTRIES = 256;
export const MAX_ZIP_PATH_BYTES = 512;
export const ZIP_FIXED_DOS_TIME = 0x0000;
export const ZIP_FIXED_DOS_DATE = 0x0021;
export const ZIP_UTF8_FLAG = 0x0800;

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const VERSION_NEEDED = 20;
const VERSION_MADE_BY = (3 << 8) | 20;
const UNIX_REGULAR_FILE_ATTRS = (0o100644 << 16) >>> 0;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const MAX_UINT32 = 0xffff_ffff;

export type ZipError =
  | { readonly _tag: "InvalidZipEntry"; readonly reason: string }
  | { readonly _tag: "DuplicateZipEntry"; readonly path: string }
  | { readonly _tag: "ArchiveTooLarge"; readonly maxBytes: number }
  | { readonly _tag: "CorruptZipArchive"; readonly reason: string };

export interface ZipEntryInput {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ZipEntryOutput {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly method: 0 | 8;
}

export interface CreateDeterministicZipOptions {
  readonly maxArchiveBytes?: number | undefined;
  readonly maxEntries?: number | undefined;
}

export interface ReadDeterministicZipOptions {
  readonly maxEntries?: number | undefined;
  readonly maxTotalUncompressedBytes?: number | undefined;
  readonly maxEntryUncompressedBytes?: number | undefined;
}

export function validateZipEntryPath(
  rawPath: string,
): Result<string, ZipError> {
  if (rawPath.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: "zip entry path must be non-empty",
      },
    };
  }
  const encodedLength = Buffer.byteLength(rawPath, "utf8");
  if (encodedLength > MAX_ZIP_PATH_BYTES) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: `zip entry path exceeds ${MAX_ZIP_PATH_BYTES} UTF-8 bytes`,
      },
    };
  }
  if (rawPath.startsWith("/") || rawPath.endsWith("/")) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: "zip entry path cannot start or end with /",
      },
    };
  }
  for (let i = 0; i < rawPath.length; i += 1) {
    const code = rawPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || rawPath[i] === "\\") {
      return {
        ok: false,
        error: {
          _tag: "InvalidZipEntry",
          reason: "zip entry path contains control character or backslash",
        },
      };
    }
  }
  if (/^[a-zA-Z]:/.test(rawPath)) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: "zip entry path cannot contain a drive prefix",
      },
    };
  }
  const segments = rawPath.split("/");
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      return {
        ok: false,
        error: {
          _tag: "InvalidZipEntry",
          reason: "zip entry path contains traversal or empty segment",
        },
      };
    }
  }
  return { ok: true, value: rawPath };
}

export function sanitizeZipFilename(rawFilename: string): string {
  const cleaned = rawFilename.trim().replaceAll("\\", "/").split("/").pop();
  const base = cleaned === undefined || cleaned.length === 0 ? "file" : cleaned;
  let safe = "";
  for (let i = 0; i < base.length; i += 1) {
    const ch = base[i];
    if (ch === undefined) continue;
    if (/^[A-Za-z0-9._-]$/.test(ch)) {
      safe += ch;
    } else {
      safe += "_";
    }
  }
  const collapsed = safe.replace(/^\.+/, "").slice(0, 120);
  if (collapsed.length === 0 || collapsed === "." || collapsed === "..") {
    return "file";
  }
  return collapsed;
}

export interface PreparedZipEntry {
  readonly path: string;
  readonly pathBytes: Buffer;
  readonly method: 0 | 8;
  readonly crc: number;
  readonly compressed: Buffer;
  readonly uncompressedSize: number;
}

export function zipPreparedEntryWireBytes(entry: PreparedZipEntry): number {
  const localHeaderSize = 30 + entry.pathBytes.byteLength;
  const centralHeaderSize = 46 + entry.pathBytes.byteLength;
  return localHeaderSize + entry.compressed.byteLength + centralHeaderSize;
}

export function prepareDeterministicZipEntry(
  entry: ZipEntryInput,
  maxArchiveBytes = MAX_ZIP_ARCHIVE_BYTES,
): Result<PreparedZipEntry, ZipError> {
  const checked = validateZipEntryPath(entry.path);
  if (!checked.ok) return checked;
  const pathBytes = Buffer.from(checked.value, "utf8");
  const rawBuf = Buffer.from(
    entry.bytes.buffer,
    entry.bytes.byteOffset,
    entry.bytes.byteLength,
  );
  if (rawBuf.byteLength > MAX_UINT32) {
    return {
      ok: false,
      error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
    };
  }
  const crc = crc32(rawBuf) >>> 0;
  let method: 0 | 8 = METHOD_STORE;
  let compressed: Buffer =
    rawBuf.byteOffset === 0 && rawBuf.byteLength === rawBuf.buffer.byteLength
      ? rawBuf
      : Buffer.from(rawBuf);
  if (rawBuf.byteLength > 0) {
    const deflated = deflateRawSync(rawBuf, {
      level: 6,
      memLevel: 8,
      strategy: constants.Z_DEFAULT_STRATEGY,
    });
    if (deflated.byteLength < rawBuf.byteLength) {
      method = METHOD_DEFLATE;
      compressed = deflated;
    }
  }
  const prepared: PreparedZipEntry = {
    path: checked.value,
    pathBytes,
    method,
    crc,
    compressed,
    uncompressedSize: rawBuf.byteLength,
  };
  const minTotalBytes = 22 + zipPreparedEntryWireBytes(prepared);
  if (minTotalBytes > maxArchiveBytes || minTotalBytes > MAX_UINT32) {
    return {
      ok: false,
      error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
    };
  }
  return { ok: true, value: prepared };
}

export function assembleDeterministicZip(
  entries: readonly PreparedZipEntry[],
  options?: CreateDeterministicZipOptions,
): Result<Uint8Array, ZipError> {
  const maxArchiveBytes = options?.maxArchiveBytes ?? MAX_ZIP_ARCHIVE_BYTES;
  const maxEntries = Math.min(options?.maxEntries ?? MAX_ZIP_ENTRIES, 0xffff);
  if (entries.length > maxEntries) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: `zip archive exceeds maximum of ${maxEntries} entries`,
      },
    };
  }

  const seen = new Set<string>();
  const sorted: PreparedZipEntry[] = [];
  let runningTotalBytes = 22;

  for (const item of entries) {
    const checked = validateZipEntryPath(item.path);
    if (!checked.ok) return checked;
    if (seen.has(checked.value)) {
      return {
        ok: false,
        error: { _tag: "DuplicateZipEntry", path: checked.value },
      };
    }
    seen.add(checked.value);
    runningTotalBytes += zipPreparedEntryWireBytes(item);
    if (runningTotalBytes > maxArchiveBytes || runningTotalBytes > MAX_UINT32) {
      return {
        ok: false,
        error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
      };
    }
    sorted.push(item);
  }

  if (runningTotalBytes > maxArchiveBytes || runningTotalBytes > MAX_UINT32) {
    return {
      ok: false,
      error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
    };
  }

  sorted.sort((a, b) => Buffer.compare(a.pathBytes, b.pathBytes));

  const output = Buffer.allocUnsafe(runningTotalBytes);
  const localOffsets: number[] = [];
  let cursor = 0;

  for (const item of sorted) {
    localOffsets.push(cursor);
    output.writeUInt32LE(LOCAL_FILE_HEADER_SIG, cursor);
    output.writeUInt16LE(VERSION_NEEDED, cursor + 4);
    output.writeUInt16LE(ZIP_UTF8_FLAG, cursor + 6);
    output.writeUInt16LE(item.method, cursor + 8);
    output.writeUInt16LE(ZIP_FIXED_DOS_TIME, cursor + 10);
    output.writeUInt16LE(ZIP_FIXED_DOS_DATE, cursor + 12);
    output.writeUInt32LE(item.crc, cursor + 14);
    output.writeUInt32LE(item.compressed.byteLength, cursor + 18);
    output.writeUInt32LE(item.uncompressedSize, cursor + 22);
    output.writeUInt16LE(item.pathBytes.byteLength, cursor + 26);
    output.writeUInt16LE(0, cursor + 28);
    cursor += 30;
    item.pathBytes.copy(output, cursor);
    cursor += item.pathBytes.byteLength;
    item.compressed.copy(output, cursor);
    cursor += item.compressed.byteLength;
  }

  const centralDirOffset = cursor;
  for (let i = 0; i < sorted.length; i += 1) {
    const item = sorted[i];
    const localOffset = localOffsets[i];
    if (item === undefined || localOffset === undefined) continue;
    output.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, cursor);
    output.writeUInt16LE(VERSION_MADE_BY, cursor + 4);
    output.writeUInt16LE(VERSION_NEEDED, cursor + 6);
    output.writeUInt16LE(ZIP_UTF8_FLAG, cursor + 8);
    output.writeUInt16LE(item.method, cursor + 10);
    output.writeUInt16LE(ZIP_FIXED_DOS_TIME, cursor + 12);
    output.writeUInt16LE(ZIP_FIXED_DOS_DATE, cursor + 14);
    output.writeUInt32LE(item.crc, cursor + 16);
    output.writeUInt32LE(item.compressed.byteLength, cursor + 20);
    output.writeUInt32LE(item.uncompressedSize, cursor + 24);
    output.writeUInt16LE(item.pathBytes.byteLength, cursor + 28);
    output.writeUInt16LE(0, cursor + 30);
    output.writeUInt16LE(0, cursor + 32);
    output.writeUInt16LE(0, cursor + 34);
    output.writeUInt16LE(0, cursor + 36);
    output.writeUInt32LE(UNIX_REGULAR_FILE_ATTRS, cursor + 38);
    output.writeUInt32LE(localOffset, cursor + 42);
    cursor += 46;
    item.pathBytes.copy(output, cursor);
    cursor += item.pathBytes.byteLength;
  }

  const centralDirSize = cursor - centralDirOffset;
  output.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, cursor);
  output.writeUInt16LE(0, cursor + 4);
  output.writeUInt16LE(0, cursor + 6);
  output.writeUInt16LE(sorted.length, cursor + 8);
  output.writeUInt16LE(sorted.length, cursor + 10);
  output.writeUInt32LE(centralDirSize, cursor + 12);
  output.writeUInt32LE(centralDirOffset, cursor + 16);
  output.writeUInt16LE(0, cursor + 20);

  return {
    ok: true,
    value: new Uint8Array(output.buffer, output.byteOffset, output.byteLength),
  };
}

export function createDeterministicZip(
  entries: readonly ZipEntryInput[],
  options?: CreateDeterministicZipOptions,
): Result<Uint8Array, ZipError> {
  const maxArchiveBytes = options?.maxArchiveBytes ?? MAX_ZIP_ARCHIVE_BYTES;
  const maxEntries = Math.min(options?.maxEntries ?? MAX_ZIP_ENTRIES, 0xffff);
  if (entries.length > maxEntries) {
    return {
      ok: false,
      error: {
        _tag: "InvalidZipEntry",
        reason: `zip archive exceeds maximum of ${maxEntries} entries`,
      },
    };
  }

  const seen = new Set<string>();
  const prepared: PreparedZipEntry[] = [];
  let runningTotalBytes = 22;

  for (const entry of entries) {
    const checked = validateZipEntryPath(entry.path);
    if (!checked.ok) return checked;
    if (seen.has(checked.value)) {
      return {
        ok: false,
        error: { _tag: "DuplicateZipEntry", path: checked.value },
      };
    }
    seen.add(checked.value);
    const preparedEntry = prepareDeterministicZipEntry(entry, maxArchiveBytes);
    if (!preparedEntry.ok) return preparedEntry;
    runningTotalBytes += zipPreparedEntryWireBytes(preparedEntry.value);
    if (runningTotalBytes > maxArchiveBytes || runningTotalBytes > MAX_UINT32) {
      return {
        ok: false,
        error: { _tag: "ArchiveTooLarge", maxBytes: maxArchiveBytes },
      };
    }
    prepared.push(preparedEntry.value);
  }

  return assembleDeterministicZip(prepared, options);
}

export function readDeterministicZip(
  bytes: Uint8Array,
  options?: ReadDeterministicZipOptions,
): Result<readonly ZipEntryOutput[], ZipError> {
  const maxEntries = options?.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxTotalUncompressedBytes =
    options?.maxTotalUncompressedBytes ?? MAX_ZIP_ARCHIVE_BYTES;
  const maxEntryUncompressedBytes =
    options?.maxEntryUncompressedBytes ?? maxTotalUncompressedBytes;

  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.byteLength < 22) {
    return {
      ok: false,
      error: {
        _tag: "CorruptZipArchive",
        reason: "archive shorter than end-of-central-directory record",
      },
    };
  }

  const minEocdOffset = Math.max(0, buf.byteLength - 22 - 65_535);
  let eocdOffset = -1;
  for (let pos = buf.byteLength - 22; pos >= minEocdOffset; pos -= 1) {
    if (buf.readUInt32LE(pos) === END_OF_CENTRAL_DIR_SIG) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.byteLength) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    return {
      ok: false,
      error: {
        _tag: "CorruptZipArchive",
        reason: "end-of-central-directory signature not found",
      },
    };
  }

  const diskNumber = buf.readUInt16LE(eocdOffset + 4);
  const startDisk = buf.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || startDisk !== 0 || entriesOnDisk !== totalEntries) {
    return {
      ok: false,
      error: {
        _tag: "CorruptZipArchive",
        reason: "multi-disk ZIP archives are not supported",
      },
    };
  }
  if (totalEntries > maxEntries) {
    return {
      ok: false,
      error: {
        _tag: "CorruptZipArchive",
        reason: `archive contains more than ${maxEntries} entries`,
      },
    };
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    return {
      ok: false,
      error: {
        _tag: "CorruptZipArchive",
        reason: "central directory extends past archive bounds",
      },
    };
  }

  const seenPaths = new Set<string>();
  const results: ZipEntryOutput[] = [];
  let cursor = centralDirOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > centralDirOffset + centralDirSize) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "truncated central directory header",
        },
      };
    }
    if (buf.readUInt32LE(cursor) !== CENTRAL_DIR_HEADER_SIG) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "invalid central directory header signature",
        },
      };
    }

    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const expectedCrc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);

    if ((flags & 0x0001) !== 0) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "encrypted ZIP entries are not supported",
        },
      };
    }
    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: `unsupported ZIP compression method ${method}`,
        },
      };
    }

    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > centralDirOffset + centralDirSize) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "central directory entry exceeds directory bounds",
        },
      };
    }

    const rawPath = buf
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8");
    const checkedPath = validateZipEntryPath(rawPath);
    if (!checkedPath.ok) return checkedPath;
    if (seenPaths.has(checkedPath.value)) {
      return {
        ok: false,
        error: { _tag: "DuplicateZipEntry", path: checkedPath.value },
      };
    }
    seenPaths.add(checkedPath.value);

    if (
      uncompressedSize > maxEntryUncompressedBytes ||
      totalUncompressed + uncompressedSize > maxTotalUncompressedBytes
    ) {
      return {
        ok: false,
        error: {
          _tag: "ArchiveTooLarge",
          maxBytes: maxTotalUncompressedBytes,
        },
      };
    }

    if (localOffset + 30 > centralDirOffset) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "local file header offset out of bounds",
        },
      };
    }
    if (buf.readUInt32LE(localOffset) !== LOCAL_FILE_HEADER_SIG) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "invalid local file header signature",
        },
      };
    }

    const localFlags = buf.readUInt16LE(localOffset + 6);
    const localMethod = buf.readUInt16LE(localOffset + 8);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    if (localFlags !== flags) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "local header flags mismatch",
        },
      };
    }
    if (localMethod !== method) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "local header compression method mismatch",
        },
      };
    }
    const localName = buf
      .subarray(localOffset + 30, localOffset + 30 + localNameLen)
      .toString("utf8");
    if (localName !== checkedPath.value) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "local header filename mismatch",
        },
      };
    }

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > centralDirOffset) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: "compressed payload exceeds archive bounds",
        },
      };
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let inflated: Buffer;
    if (method === METHOD_STORE) {
      if (compressedSlice.byteLength !== uncompressedSize) {
        return {
          ok: false,
          error: {
            _tag: "CorruptZipArchive",
            reason: "stored entry size mismatch",
          },
        };
      }
      inflated = Buffer.from(compressedSlice);
    } else {
      const remainingBudget = Math.min(
        maxEntryUncompressedBytes,
        maxTotalUncompressedBytes - totalUncompressed,
      );
      try {
        inflated = inflateRawSync(compressedSlice, {
          maxOutputLength: remainingBudget,
        });
      } catch {
        return {
          ok: false,
          error: {
            _tag: "CorruptZipArchive",
            reason:
              "failed to inflate entry or entry exceeded uncompressed cap",
          },
        };
      }
      if (inflated.byteLength !== uncompressedSize) {
        return {
          ok: false,
          error: {
            _tag: "CorruptZipArchive",
            reason: "inflated entry length mismatch",
          },
        };
      }
    }

    const actualCrc = crc32(inflated) >>> 0;
    if (actualCrc !== expectedCrc) {
      return {
        ok: false,
        error: {
          _tag: "CorruptZipArchive",
          reason: `CRC-32 mismatch for ${checkedPath.value}`,
        },
      };
    }

    totalUncompressed += inflated.byteLength;
    results.push({
      path: checkedPath.value,
      bytes: new Uint8Array(
        inflated.buffer,
        inflated.byteOffset,
        inflated.byteLength,
      ),
      crc32: actualCrc,
      compressedSize,
      uncompressedSize,
      method,
    });
    cursor = headerEnd;
  }

  return { ok: true, value: results };
}
