import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderContractsGeneratedSource } from "@nech/runtime";

export const CONTRACTS_GENERATED_PATH = resolve(
  import.meta.dir,
  "..",
  "packages",
  "contracts",
  "src",
  "contracts.generated.ts",
);

export function isGeneratedContractsFresh(
  targetPath: string = CONTRACTS_GENERATED_PATH,
): boolean {
  if (!existsSync(targetPath)) {
    return false;
  }
  const actual = readFileSync(targetPath, "utf8");
  const expected = renderContractsGeneratedSource();
  return actual === expected;
}

export function writeGeneratedContracts(
  targetPath: string = CONTRACTS_GENERATED_PATH,
): void {
  writeFileSync(targetPath, renderContractsGeneratedSource(), "utf8");
}

if (import.meta.main) {
  const checkOnly = Bun.argv.includes("--check");
  if (checkOnly) {
    if (!isGeneratedContractsFresh()) {
      console.error(
        `FAIL contracts: ${join("packages", "contracts", "src", "contracts.generated.ts")} is stale; run bun run contracts:generate`,
      );
      process.exit(1);
    }
    console.log("PASS contracts: generated DTOs and JSON Schemas are fresh.");
  } else {
    writeGeneratedContracts();
    console.log(
      "Updated packages/contracts/src/contracts.generated.ts from ContractBridge.",
    );
  }
}
