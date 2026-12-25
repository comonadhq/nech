import { afterAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  MAX_INLINE_ICON_BYTES,
  NECH_INLINE_ICON_DATA_URI,
  NECH_MARK_PATH,
} from "@nech/contracts";
import {
  findStaleBrandIcons,
  writeBrandIcons,
} from "../tooling/generate-brand-icons";
import { decodePngPixels } from "./png-pixels";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CLEAR = "#00000000";
const COBALT = "#2a4bf0ff";
const WHITE = "#ffffffff";
const GENERATOR = "tooling/generate-brand-icons.ts";
const INLINE_ICON_SOURCE = "packages/contracts/src/mcp-identity-icon.ts";

function decodeInlinePngBytes(): Uint8Array {
  const prefix = "data:image/png;base64,";
  expect(NECH_INLINE_ICON_DATA_URI.startsWith(prefix)).toBe(true);
  return new Uint8Array(
    Buffer.from(NECH_INLINE_ICON_DATA_URI.slice(prefix.length), "base64"),
  );
}

function copyGeneratorTree(parent: string): string {
  const copy = mkdtempSync(join(parent, "copy-"));
  for (const path of [GENERATOR, "packages/contracts"]) {
    cpSync(resolve(REPO_ROOT, path), join(copy, path), { recursive: true });
  }
  mkdirSync(join(copy, "node_modules/@nech"), { recursive: true });
  for (const name of ["next", "react"]) {
    symlinkSync(
      resolve(REPO_ROOT, "node_modules", name),
      join(copy, "node_modules", name),
    );
  }
  symlinkSync(
    join(copy, "packages/contracts"),
    join(copy, "node_modules/@nech/contracts"),
  );
  return copy;
}

function runGenerator(
  root: string,
  flags: readonly string[],
): { readonly exitCode: number; readonly stderr: string } {
  const { exitCode, stderr } = Bun.spawnSync([
    process.execPath,
    join(root, GENERATOR),
    ...flags,
  ]);
  return { exitCode, stderr: stderr.toString() };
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
    expect(webSvg).toContain('role="img" aria-label="Nech"');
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

  test("the 128 pixel icon is a white cord on a Cobalt tile with clear corners", () => {
    const icon = decodePngPixels(decodeInlinePngBytes());
    expect([icon.width, icon.height]).toEqual([128, 128]);
    expect([
      icon.colorAt(0, 0),
      icon.colorAt(127, 0),
      icon.colorAt(0, 127),
      icon.colorAt(127, 127),
    ]).toEqual([CLEAR, CLEAR, CLEAR, CLEAR]);
    expect({
      topEdge: icon.colorAt(64, 0),
      aboveDiagonal: icon.colorAt(80, 40),
      belowDiagonal: icon.colorAt(48, 88),
    }).toEqual({
      topEdge: COBALT,
      aboveDiagonal: COBALT,
      belowDiagonal: COBALT,
    });
    expect({
      leftStem: icon.colorAt(32, 80),
      diagonal: icon.colorAt(64, 64),
      rightStem: icon.colorAt(95, 48),
    }).toEqual({ leftStem: WHITE, diagonal: WHITE, rightStem: WHITE });
  });

  test.each([
    [16, 0],
    [32, 1],
  ] as const)(
    "the %i pixel favicon frame keeps solid stems and clear corners",
    (size, index) => {
      const ico = readFileSync(
        resolve(REPO_ROOT, "apps/web/public/favicon.ico"),
      );
      const entry = 6 + 16 * index;
      const start = ico.readUInt32LE(entry + 12);
      const frame = decodePngPixels(
        ico.subarray(start, start + ico.readUInt32LE(entry + 8)),
      );
      expect([frame.width, frame.height]).toEqual([size, size]);
      expect(frame.colorAt(0, 0)).toBe(CLEAR);
      expect(frame.colorAt(size / 2, 0)).toBe(COBALT);
      expect(frame.colorAt(size / 4, (size * 5) / 8)).toBe(WHITE);
      expect(frame.colorAt((size * 3) / 4 - 1, (size * 3) / 8)).toBe(WHITE);
    },
  );
});

describe("one shape makes every icon file", () => {
  const scratch = mkdtempSync(join(tmpdir(), "nech-brand-icons-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  test("each committed icon file equals the output of the generator", async () => {
    expect(await findStaleBrandIcons()).toEqual([]);
  });

  test("the check names a changed file and a missing file", async () => {
    await writeBrandIcons(scratch);
    expect(await findStaleBrandIcons(scratch)).toEqual([]);

    appendFileSync(join(scratch, "apps/app/public/favicon.ico"), "x");
    unlinkSync(join(scratch, "apps/web/public/icon.svg"));
    expect([...(await findStaleBrandIcons(scratch))].sort()).toEqual([
      "apps/app/public/favicon.ico",
      "apps/web/public/icon.svg",
    ]);
  });

  test.each([
    [
      "holds merge conflict markers",
      (file: string) =>
        writeFileSync(file, "<<<<<<< ours\n=======\n>>>>>>> theirs\n"),
    ],
    ["is missing", (file: string) => unlinkSync(file)],
  ] as const)(
    "the generator names and repairs an inline icon source that %s",
    async (_name, damage) => {
      const copy = copyGeneratorTree(scratch);
      await writeBrandIcons(copy);
      damage(join(copy, INLINE_ICON_SOURCE));

      expect(runGenerator(copy, ["--check"])).toEqual({
        exitCode: 1,
        stderr: `FAIL brand: ${INLINE_ICON_SOURCE} differ from the mark; run bun run brand:generate\n`,
      });
      expect(runGenerator(copy, [])).toEqual({ exitCode: 0, stderr: "" });
      expect(await findStaleBrandIcons(copy)).toEqual([]);
    },
  );

  test("only the contracts source and the generated SVG files hold the path", () => {
    const files = new Bun.Glob("**/*.{ts,tsx,js,mjs,css,svg,html,md,json}");
    const holders = [...files.scanSync({ cwd: REPO_ROOT, onlyFiles: true })]
      .filter((file) => !/(^|\/)(node_modules|\.next|dist)\//.test(file))
      .filter((file) =>
        readFileSync(resolve(REPO_ROOT, file), "utf8").includes(NECH_MARK_PATH),
      )
      .sort();
    expect(holders).toEqual([
      "apps/app/public/icon.svg",
      "apps/web/public/icon.svg",
      "packages/contracts/src/brand-mark.ts",
    ]);
  });
});
