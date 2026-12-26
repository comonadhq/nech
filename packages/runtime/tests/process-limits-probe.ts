import { dlopen, read } from "bun:ffi";
import {
  closeSync,
  openSync,
  readFileSync,
  readlinkSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { limitThisProcess, PERMITTED_CALLS } from "../src/process-limits";

const [parent = "", folder = ""] = process.argv.slice(2);
const parentId = Number(parent);
const { symbols: libc } = dlopen("libc.so.6", {
  syscall: {
    args: ["i64", "i64", "i64", "i64", "i64", "i64", "i64"],
    returns: "i64",
  },
  __errno_location: { args: [], returns: "ptr" },
});
const errorPlace = libc.__errno_location();
const NOT_PERMITTED = 1;
const UNKNOWN_CALL = 38;

const call = (number: number, ...values: number[]): number => {
  const [one = 0, two = 0, three = 0, four = 0, five = 0] = values;
  return Number(libc.syscall(number, one, two, three, four, five, 0));
};
const isPermitted = (number: number, ...values: number[]): boolean => {
  if (call(number, ...values) >= 0) return true;
  const error = errorPlace === null ? NOT_PERMITTED : read.i32(errorPlace, 0);
  return error !== NOT_PERMITTED && error !== UNKNOWN_CALL;
};

const NO_SIGNAL = 0;
const SHARES_MEMORY = 0x100;
const SHARES_SIGNALS = 0x800;
const TWO_FLAGS_THAT_EXCLUDE_EACH_OTHER = 0x1000 | 0x100000;
const FLAGS_THAT_START_NOTHING =
  SHARES_MEMORY | SHARES_SIGNALS | TWO_FLAGS_THAT_EXCLUDE_EACH_OTHER;
const ATTACH_WITHOUT_STOP = 0x4206;
const SET_OWNER_OF_SIGNALS = 8;
const sleepers = [1, 2].map(() => {
  const sleeper = Bun.spawn(["sleep", "5"], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  sleeper.unref();
  return sleeper.pid;
});
const CLOCK_GETTIME = 228;
const clockOf = (processId: number): number => (~processId << 3) | 2;
const niceValueOf = (processId: number): number => 20 - call(140, 0, processId);
const leaveSharedMemory = (): boolean => {
  const id = call(29, 0, 4096, 0o600);
  return id >= 0 && isPermitted(31, id);
};

const attempts: Record<string, () => boolean> = {
  "open a file": () => {
    closeSync(openSync("/etc/hostname", "r"));
    return true;
  },
  "read the settings of the API": () =>
    readFileSync(`/proc/${parent}/environ`).length > 0,
  "follow a link of the API": () =>
    readlinkSync(`/proc/${parent}/exe`).length > 0,
  "write a file": () => {
    writeFileSync(`${folder}/written-${process.pid}`, "x");
    return true;
  },
  "move a file": () => {
    renameSync(`${folder}/here`, `${folder}/there`);
    renameSync(`${folder}/there`, `${folder}/here`);
    return true;
  },
  "open a connection": () => isPermitted(41, 2, 1),
  "start a program": () => Bun.spawnSync(["true"]).exitCode === 0,
  "start a second process": () => isPermitted(56, FLAGS_THAT_START_NOTHING),
  "send a signal": () => isPermitted(62, parentId, NO_SIGNAL),
  "send a signal to a thread": () =>
    isPermitted(234, parentId, parentId, NO_SIGNAL),
  "send a signal with an open file": () =>
    isPermitted(72, 0, SET_OWNER_OF_SIGNALS, parentId),
  "leave shared memory behind": leaveSharedMemory,
  "slow the API down": () =>
    isPermitted(141, 0, parentId, niceValueOf(parentId)),
  "change the limits of the API": () => isPermitted(302, parentId, 7),
  "read the memory of a different process": () => isPermitted(310, parentId),
  "control a different process": () =>
    isPermitted(101, ATTACH_WITHOUT_STOP, sleepers.shift() ?? 0),
  "read the load of the machine": () => isPermitted(99),
  "follow the work of the API with its clock": () =>
    isPermitted(CLOCK_GETTIME, clockOf(parentId)),
  "use a call that is newer than the list": () => isPermitted(434, parentId),
};

const tryEach = () =>
  Object.fromEntries(
    Object.entries(attempts).map(([name, attempt]) => {
      try {
        return [name, attempt()];
      } catch {
        return [name, false];
      }
    }),
  );

const CALLS_WITH_A_RULE = [56, CLOCK_GETTIME, 234];
const TRACE_CALLS_THAT_LINUX_NEVER_FILTERS = [335, 336];
const listOtherPermittedCalls = (): number[] => {
  const known = new Set<number>([
    ...Object.values(PERMITTED_CALLS),
    ...CALLS_WITH_A_RULE,
    ...TRACE_CALLS_THAT_LINUX_NEVER_FILTERS,
  ]);
  return Array.from({ length: 1000 }, (_, number) => number).filter(
    (number) => !known.has(number) && isPermitted(number),
  );
};

const before = tryEach();
const limits = limitThisProcess();
const after = tryEach();
const otherCalls = limits === "set" ? listOtherPermittedCalls() : null;
const canReadTheTime = isPermitted(CLOCK_GETTIME, 1);
process.stdout.write(
  JSON.stringify({
    before,
    limits,
    after,
    otherCalls,
    canReadTheTime,
    permitted: Object.keys(PERMITTED_CALLS).sort(),
  }),
);
