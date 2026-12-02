import { writeSync } from "node:fs";
import type { Result } from "./result";

export type { Result } from "./result";

export interface GateLeg {
  readonly name: string;
  readonly command: string;
}

export type LegOutcome =
  | { readonly kind: "pass" }
  | { readonly kind: "exit"; readonly code: number }
  | { readonly kind: "signal"; readonly signal: string };

export interface GateResult {
  readonly leg: GateLeg;
  readonly outcome: LegOutcome | { readonly kind: "skip" };
  readonly seconds: number;
}

export interface GateSummary {
  readonly results: readonly GateResult[];
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly exitCode: 0 | 1;
}

export type ParseLegsResult =
  | { readonly ok: true; readonly legs: readonly GateLeg[] }
  | { readonly ok: false; readonly error: string };

export type LegRunner = (leg: GateLeg) => Promise<LegOutcome>;

const USAGE = 'usage: bun tooling/gates.ts "<name>=<command>" ...';

export function parseLegs(args: readonly string[]): ParseLegsResult {
  if (args.length === 0) return { ok: false, error: "no leg given" };
  const legs: GateLeg[] = [];
  for (const [at, arg] of args.entries()) {
    const split = arg.indexOf("=");
    const where = `argument ${at + 1} ${JSON.stringify(arg)}`;
    if (split === -1) return { ok: false, error: `${where} has no "="` };
    const name = arg.slice(0, split);
    const command = arg.slice(split + 1);
    if (name === "") return { ok: false, error: `${where} has an empty name` };
    if (name.startsWith("-")) {
      return { ok: false, error: `${where} is a flag, not a leg` };
    }
    if (command.trim() === "") {
      return { ok: false, error: `${where} has an empty command` };
    }
    if (legs.some((leg) => leg.name === name)) {
      return { ok: false, error: `${where} repeats the name "${name}"` };
    }
    legs.push({ name, command });
  }
  return { ok: true, legs };
}

function printLine(text: string): void {
  writeSync(1, `${text}\n`);
}

export function formatLine({ leg, outcome, seconds }: GateResult): string {
  const time = `(${seconds.toFixed(2)} s)`;
  switch (outcome.kind) {
    case "pass":
      return `PASS ${leg.name} ${time}`;
    case "exit":
      return `FAIL ${leg.name}: exit ${outcome.code} ${time}`;
    case "signal":
      return `FAIL ${leg.name}: killed by ${outcome.signal} ${time}`;
    case "skip":
      return `SKIP ${leg.name}: not run, an earlier leg was killed ${time}`;
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
}

async function spawnLeg(leg: GateLeg): Promise<LegOutcome> {
  const child = Bun.spawn(["bash", "-c", leg.command], {
    stdio: ["inherit", "inherit", "inherit"],
  });
  const code = await child.exited;
  if (child.signalCode !== null) {
    return { kind: "signal", signal: String(child.signalCode) };
  }
  return code === 0 ? { kind: "pass" } : { kind: "exit", code };
}

export type GateRunResult = Result<GateSummary, GateSummary>;

export async function runGates(
  legs: readonly GateLeg[],
  runner: LegRunner = spawnLeg,
  log?: (line: string) => void,
): Promise<GateRunResult> {
  const results: GateResult[] = [];
  let killed = false;

  for (const leg of legs) {
    if (killed) {
      const skipped: GateResult = {
        leg,
        outcome: { kind: "skip" },
        seconds: 0,
      };
      results.push(skipped);
      log?.(formatLine(skipped));
      continue;
    }
    log?.(`--- ${leg.name}: ${leg.command}`);
    const started = performance.now();
    const outcome = await runner(leg);
    const result: GateResult = {
      leg,
      outcome,
      seconds: (performance.now() - started) / 1000,
    };
    results.push(result);
    log?.(formatLine(result));
    killed = outcome.kind === "signal";
  }

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const result of results) {
    switch (result.outcome.kind) {
      case "pass":
        passed += 1;
        break;
      case "exit":
      case "signal":
        failed += 1;
        break;
      case "skip":
        skipped += 1;
        break;
      default: {
        const exhaustive: never = result.outcome;
        return exhaustive;
      }
    }
  }

  const summary: GateSummary = {
    results,
    passed,
    failed,
    skipped,
    exitCode: failed === 0 ? 0 : 1,
  };
  return failed === 0
    ? { ok: true, value: summary }
    : { ok: false, error: summary };
}

async function main(args: readonly string[]): Promise<number> {
  const parsed = parseLegs(args);
  if (!parsed.ok) {
    writeSync(2, `gates: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const run = await runGates(parsed.legs, spawnLeg, printLine);
  const summary = run.ok ? run.value : run.error;
  printLine(
    `=== gates: ${summary.passed} PASS, ${summary.failed} FAIL, ${summary.skipped} SKIP`,
  );
  for (const result of summary.results) {
    printLine(formatLine(result));
  }
  return summary.exitCode;
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)));
}
