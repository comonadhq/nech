import { dlopen } from "bun:ffi";
import type { Result } from "@nech/auth";

const PR_SET_DUMPABLE = 4;
const NOT_READABLE = 0;

type ProcessControl = (option: number, value: number) => number;

const askTheKernel: ProcessControl = (option, value) =>
  dlopen("libc.so.6", {
    prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
  }).symbols.prctl(option, value, 0, 0, 0);

export function closeThisProcess(
  platform: NodeJS.Platform = process.platform,
  processControl: ProcessControl = askTheKernel,
): Result<null, string> {
  if (platform !== "linux") return { ok: true, value: null };
  return processControl(PR_SET_DUMPABLE, NOT_READABLE) === 0
    ? { ok: true, value: null }
    : {
        ok: false,
        error:
          "The API could not close itself for its own child processes, so it does not start.",
      };
}
