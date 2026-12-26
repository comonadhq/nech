import { dlopen } from "bun:ffi";
import {
  closeSync,
  openSync,
  readFileSync,
  readlinkSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { limitThisProcess } from "../src/process-limits";

const [parent = "", folder = ""] = process.argv.slice(2);
const parentId = Number(parent);
const { symbols: libc } = dlopen("libc.so.6", {
  syscall: {
    args: ["i64", "i64", "i64", "i64", "i64", "i64"],
    returns: "i64",
  },
});
const call = (number: number, one = 0, two = 0, three = 0, four = 0): boolean =>
  Number(libc.syscall(number, one, two, three, four, 0)) >= 0;

const SIGNAL_THAT_DOES_NOTHING = 0;
const ATTACH_WITHOUT_STOP = 0x4206;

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
  "open a connection": () => call(41, 2, 1),
  "start a program": () => Bun.spawnSync(["true"]).exitCode === 0,
  "send a signal": () => call(62, parentId, SIGNAL_THAT_DOES_NOTHING),
  "send a signal to a thread": () =>
    call(234, parentId, parentId, SIGNAL_THAT_DOES_NOTHING),
  "slow the API down": () => call(141, 0, parentId, 0),
  "change the limits of the API": () => call(302, parentId, 7, 0, 0),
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

const before = tryEach();
const limits = limitThisProcess();
const after = tryEach();
const isAttached = call(101, ATTACH_WITHOUT_STOP, parentId);
process.stdout.write(JSON.stringify({ before, limits, after, isAttached }));
