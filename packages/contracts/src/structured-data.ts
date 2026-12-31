export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type DataPayload = Readonly<Record<string, JsonValue>>;

function validString(value: string): boolean {
  return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
}

function fitsPayload(value: object): boolean {
  let bytes = 0;
  for (const char of JSON.stringify(value)) {
    const code = char.charCodeAt(0);
    bytes += char.length === 2 ? 4 : code < 128 ? 1 : code < 2048 ? 2 : 3;
    if (bytes > 16384) return false;
  }
  return true;
}

export function isDataPayload(value: unknown): value is DataPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  let count = 0;
  function visit(node: unknown, depth: number): boolean {
    if (typeof node === "string") return validString(node);
    if (typeof node === "number") return Number.isFinite(node);
    if (node === null || typeof node === "boolean") return true;
    if (typeof node !== "object" || depth > 6) return false;
    if (Array.isArray(node)) {
      count += node.length;
      return count <= 200 && node.every((child) => visit(child, depth + 1));
    }
    if (
      Object.getPrototypeOf(node) !== Object.prototype &&
      Object.getPrototypeOf(node) !== null
    )
      return false;
    for (const [key, child] of Object.entries(node)) {
      if (
        ++count > 200 ||
        !validString(key) ||
        ["__proto__", "constructor", "prototype"].includes(key) ||
        !visit(child, depth + 1)
      )
        return false;
    }
    return true;
  }
  return visit(value, 1) && count > 0 && fitsPayload(value);
}

export function isDataTitle(value: string): boolean {
  return (
    value.trim() === value &&
    value.length > 0 &&
    [...value].length <= 120 &&
    validString(value) &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}

export const DATA_SCHEMA_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;

export function isDataBlock(value: unknown): value is {
  readonly type: "data";
  readonly data: DataPayload;
  readonly title?: string;
  readonly schema?: string;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    value.type === "data" &&
    "data" in value &&
    isDataPayload(value.data) &&
    (!("title" in value) ||
      (typeof value.title === "string" && isDataTitle(value.title))) &&
    (!("schema" in value) ||
      (typeof value.schema === "string" &&
        DATA_SCHEMA_PATTERN.test(value.schema))) &&
    Object.keys(value).every((key) =>
      ["type", "data", "schema", "title"].includes(key),
    )
  );
}

export function withinDataBlockLimits(
  blocks: readonly { readonly type: string }[],
): boolean {
  const count = blocks.filter((block) => block.type === "data").length;
  return (
    count === 0 ||
    (count <= 8 &&
      blocks.length <= 64 &&
      !blocks.some((block) => block.type === "redacted"))
  );
}
