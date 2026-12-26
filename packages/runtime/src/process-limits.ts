import { dlopen, ptr } from "bun:ffi";

export type ProcessLimits = "set" | "not_needed" | "refused";
export const LIMITS_REFUSED_CODE = 3;

const REFUSED_CALLS = {
  open: 2,
  creat: 85,
  openat: 257,
  open_by_handle_at: 304,
  readlink: 89,
  readlinkat: 267,
  truncate: 76,
  rename: 82,
  mkdir: 83,
  rmdir: 84,
  link: 86,
  unlink: 87,
  symlink: 88,
  chmod: 90,
  chown: 92,
  lchown: 94,
  mknod: 133,
  mkdirat: 258,
  mknodat: 259,
  fchownat: 260,
  unlinkat: 263,
  renameat: 264,
  linkat: 265,
  symlinkat: 266,
  fchmodat: 268,
  renameat2: 316,
  socket: 41,
  connect: 42,
  accept: 43,
  bind: 49,
  listen: 50,
  socketpair: 53,
  accept4: 288,
  fork: 57,
  vfork: 58,
  execve: 59,
  execveat: 322,
  kill: 62,
  rt_sigqueueinfo: 129,
  tkill: 200,
  rt_tgsigqueueinfo: 297,
  ptrace: 101,
  process_vm_readv: 310,
  process_vm_writev: 311,
  kcmp: 312,
  setpriority: 141,
  sched_setparam: 142,
  sched_setscheduler: 144,
  setrlimit: 160,
  sched_setaffinity: 203,
  ioprio_set: 251,
  migrate_pages: 256,
  move_pages: 279,
  prlimit64: 302,
  sched_setattr: 314,
  pivot_root: 155,
  chroot: 161,
  mount: 165,
  umount2: 166,
  init_module: 175,
  kexec_load: 246,
  add_key: 248,
  request_key: 249,
  keyctl: 250,
  unshare: 272,
  perf_event_open: 298,
  setns: 308,
  finit_module: 313,
  bpf: 321,
  userfaultfd: 323,
} as const;
const CLONE = 56;
const TGKILL = 234;
const FIRST_NEW_CALL = 424;
const FIRST_CALL_OF_X32 = 0x40000000;

const X86_64 = 0xc000003e;
const CLONE_THREAD = 0x00010000;
const OFFSET = { call: 0, architecture: 4, firstArgument: 16 } as const;
const STEP = {
  load: 0x20,
  isEqual: 0x15,
  isAtLeast: 0x35,
  hasBit: 0x45,
  answer: 0x06,
} as const;
const ANSWER = {
  allow: 0x7fff0000,
  stop: 0x80000000,
  notPermitted: 0x00050001,
  unknownCall: 0x00050026,
} as const;

const step = (
  code: number,
  value: number,
  skipWhenTrue = 0,
  skipWhenFalse = 0,
): Buffer => {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt16LE(code, 0);
  bytes.writeUInt8(skipWhenTrue, 2);
  bytes.writeUInt8(skipWhenFalse, 3);
  bytes.writeUInt32LE(value, 4);
  return bytes;
};

const filterFor = (processId: number): Buffer =>
  Buffer.concat([
    step(STEP.load, OFFSET.architecture),
    step(STEP.isEqual, X86_64, 1, 0),
    step(STEP.answer, ANSWER.stop),
    step(STEP.load, OFFSET.call),
    step(STEP.isAtLeast, FIRST_CALL_OF_X32, 0, 1),
    step(STEP.answer, ANSWER.stop),
    step(STEP.isAtLeast, FIRST_NEW_CALL, 0, 1),
    step(STEP.answer, ANSWER.unknownCall),
    ...Object.values(REFUSED_CALLS).flatMap((call) => [
      step(STEP.isEqual, call, 0, 1),
      step(STEP.answer, ANSWER.notPermitted),
    ]),
    step(STEP.isEqual, CLONE, 0, 4),
    step(STEP.load, OFFSET.firstArgument),
    step(STEP.hasBit, CLONE_THREAD, 1, 0),
    step(STEP.answer, ANSWER.notPermitted),
    step(STEP.answer, ANSWER.allow),
    step(STEP.isEqual, TGKILL, 0, 3),
    step(STEP.load, OFFSET.firstArgument),
    step(STEP.isEqual, processId, 1, 0),
    step(STEP.answer, ANSWER.notPermitted),
    step(STEP.answer, ANSWER.allow),
  ]);

const SET_NOT_READABLE = 4;
const SET_NO_NEW_RIGHTS = 38;
const SECCOMP = 317;
const SET_FILTER = 1;
const FOR_ALL_THREADS = 1;

export function limitThisProcess(): ProcessLimits {
  if (process.platform !== "linux" || process.arch !== "x64")
    return "not_needed";
  const { symbols: libc } = dlopen("libc.so.6", {
    prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
    syscall: { args: ["i64", "u64", "u64", "ptr"], returns: "i64" },
  });
  const filter = filterFor(process.pid);
  const program = Buffer.alloc(16);
  program.writeUInt16LE(filter.length / 8, 0);
  program.writeBigUInt64LE(BigInt(ptr(filter)), 8);
  const isSet =
    libc.prctl(SET_NOT_READABLE, 0, 0, 0, 0) === 0 &&
    libc.prctl(SET_NO_NEW_RIGHTS, 1, 0, 0, 0) === 0 &&
    Number(libc.syscall(SECCOMP, SET_FILTER, FOR_ALL_THREADS, ptr(program))) ===
      0;
  return isSet && filter.length > 0 ? "set" : "refused";
}
