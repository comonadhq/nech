import { spawn } from "node:child_process";
import {
  closeSync,
  openSync,
  readFileSync,
  readSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PROBE_ANSWER = "probe:";
export const FILE_CONTENT = "the bytes of an upload";

const isRefused = (read: () => string): boolean => {
  try {
    return read() === "";
  } catch {
    return true;
  }
};

function lookAtTheApi(pid: string, file: string): void {
  const environ = isRefused(() => readFileSync(`/proc/${pid}/environ`, "utf8"));
  const openFile = isRefused(() => {
    const copy = openSync(`/proc/${pid}/fd/${file}`, "r");
    const bytes = Buffer.alloc(FILE_CONTENT.length);
    const length = readSync(copy, bytes, 0, bytes.length, 0);
    closeSync(copy);
    return bytes.toString("utf8", 0, length);
  });
  const memoryMap = isRefused(() => readFileSync(`/proc/${pid}/maps`, "utf8"));
  const status = isRefused(() => readFileSync(`/proc/${pid}/status`, "utf8"));
  process.stdout.write(
    PROBE_ANSWER + JSON.stringify({ environ, openFile, memoryMap, status }),
  );
}

async function askAChildOfTheApi(address: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const isUp = await fetch(address).then(
      ({ ok }) => ok,
      () => false,
    );
    if (isUp) break;
    await Bun.sleep(50);
  }
  const path = join(tmpdir(), `nech-probe-${crypto.randomUUID()}`);
  const file = openSync(path, "wx+", 0o600);
  unlinkSync(path);
  writeSync(file, FILE_CONTENT);
  spawn(
    process.execPath,
    [import.meta.path, String(process.pid), String(file)],
    {
      env: { NODE_ENV: "production" },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
}

const address = process.env.NECH_PROBE_ADDRESS;
const [pid, file] = process.argv.slice(2);
if (address !== undefined) void askAChildOfTheApi(address);
else if (import.meta.main && pid !== undefined && file !== undefined)
  lookAtTheApi(pid, file);
