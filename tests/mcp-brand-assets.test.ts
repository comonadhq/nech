import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MAX_INLINE_ICON_BYTES,
  NECH_INLINE_ICON_DATA_URI,
} from "@nech/contracts";

const REPO_ROOT = resolve(import.meta.dir, "..");

function decodeInlinePngBytes(): Uint8Array {
  const prefix = "data:image/png;base64,";
  expect(NECH_INLINE_ICON_DATA_URI.startsWith(prefix)).toBe(true);
  return new Uint8Array(
    Buffer.from(NECH_INLINE_ICON_DATA_URI.slice(prefix.length), "base64"),
  );
}

describe("Nech brand icon and favicon asset parity", () => {
  test("[control:mcp-brand-assets-parity] apps/web and apps/app public assets match inline PNG bytes and valid SVG/ICO headers", () => {
    const inlinePng = decodeInlinePngBytes();
    expect(inlinePng.byteLength).toBeLessThan(MAX_INLINE_ICON_BYTES);

    const webPng = new Uint8Array(
      readFileSync(resolve(REPO_ROOT, "apps/web/public/icon-128.png")),
    );
    const appPng = new Uint8Array(
      readFileSync(resolve(REPO_ROOT, "apps/app/public/icon-128.png")),
    );
    expect(Buffer.compare(webPng, inlinePng)).toBe(0);
    expect(Buffer.compare(appPng, inlinePng)).toBe(0);

    const webSvg = readFileSync(
      resolve(REPO_ROOT, "apps/web/public/icon.svg"),
      "utf8",
    );
    const appSvg = readFileSync(
      resolve(REPO_ROOT, "apps/app/public/icon.svg"),
      "utf8",
    );
    expect(webSvg).toBe(appSvg);
    expect(webSvg).toContain("<svg");
    expect(webSvg).toContain('viewBox="0 0 128 128"');
    expect(webSvg).not.toContain("<script");

    const webIco = new Uint8Array(
      readFileSync(resolve(REPO_ROOT, "apps/web/public/favicon.ico")),
    );
    const appIco = new Uint8Array(
      readFileSync(resolve(REPO_ROOT, "apps/app/public/favicon.ico")),
    );
    expect(Buffer.compare(webIco, appIco)).toBe(0);
    const view = new DataView(
      webIco.buffer,
      webIco.byteOffset,
      webIco.byteLength,
    );
    expect(view.getUint16(0, true)).toBe(0);
    expect(view.getUint16(2, true)).toBe(1);
    expect(view.getUint16(4, true)).toBe(2);
    expect(webIco[6]).toBe(16);
    expect(webIco[7]).toBe(16);
    expect(webIco[22]).toBe(32);
    expect(webIco[23]).toBe(32);
  });
});
