import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderDesignTokensCss } from "@nech/design-tokens";

export const TOKENS_GENERATED_CSS_PATH = resolve(
  import.meta.dir,
  "..",
  "packages",
  "design-tokens",
  "src",
  "tokens.generated.css",
);

export function isGeneratedTokensCssFresh(
  targetPath: string = TOKENS_GENERATED_CSS_PATH,
): boolean {
  if (!existsSync(targetPath)) {
    return false;
  }
  return readFileSync(targetPath, "utf8") === renderDesignTokensCss();
}

export function writeGeneratedTokensCss(
  targetPath: string = TOKENS_GENERATED_CSS_PATH,
): void {
  writeFileSync(targetPath, renderDesignTokensCss(), "utf8");
}

if (import.meta.main) {
  const checkOnly = Bun.argv.includes("--check");
  if (checkOnly) {
    if (!isGeneratedTokensCssFresh()) {
      console.error(
        `FAIL tokens: ${join("packages", "design-tokens", "src", "tokens.generated.css")} is stale; run bun run tokens:generate`,
      );
      process.exit(1);
    }
    console.log("PASS tokens: generated CSS token sheet is fresh.");
  } else {
    writeGeneratedTokensCss();
    console.log(
      "Updated packages/design-tokens/src/tokens.generated.css from designTokens.",
    );
  }
}
