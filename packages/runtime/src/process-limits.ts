import { dlopen, ptr } from "bun:ffi";

export type ProcessLimits = "set" | "not_needed" | "refused";
export const LIMITS_REFUSED_CODE = 3;

export const PERMITTED_CALLS = {
  read: 0,
  write: 1,
  close: 3,
  fstat: 5,
  poll: 7,
  lseek: 8,
  readv: 19,
  writev: 20,
  sendto: 44,
  recvfrom: 45,
  shutdown: 48,
  epoll_wait: 232,
  epoll_ctl: 233,
  epoll_pwait: 281,
  eventfd2: 290,
  epoll_create1: 291,
  mmap: 9,
  mprotect: 10,
  munmap: 11,
  brk: 12,
  mremap: 25,
  madvise: 28,
  rt_sigaction: 13,
  rt_sigprocmask: 14,
  rt_sigreturn: 15,
  sigaltstack: 131,
  sched_yield: 24,
  gettid: 186,
  futex: 202,
  sched_getaffinity: 204,
  set_robust_list: 273,
  membarrier: 324,
  rseq: 334,
  getpid: 39,
  getrandom: 318,
  nanosleep: 35,
  restart_syscall: 219,
  clock_getres: 229,
  clock_nanosleep: 230,
  exit: 60,
  exit_group: 231,
} as const;
const CLONE = 56;
const TGKILL = 234;
const CLOCK_GETTIME = 228;
const FIRST_CLOCK_OF_A_PROCESS = 0x80000000;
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
    ...Object.values(PERMITTED_CALLS).flatMap((call) => [
      step(STEP.isEqual, call, 0, 1),
      step(STEP.answer, ANSWER.allow),
    ]),
    step(STEP.isEqual, CLONE, 0, 4),
    step(STEP.load, OFFSET.firstArgument),
    step(STEP.hasBit, CLONE_THREAD, 0, 1),
    step(STEP.answer, ANSWER.allow),
    step(STEP.answer, ANSWER.notPermitted),
    step(STEP.isEqual, CLOCK_GETTIME, 0, 4),
    step(STEP.load, OFFSET.firstArgument),
    step(STEP.isAtLeast, FIRST_CLOCK_OF_A_PROCESS, 0, 1),
    step(STEP.answer, ANSWER.notPermitted),
    step(STEP.answer, ANSWER.allow),
    step(STEP.isEqual, TGKILL, 0, 3),
    step(STEP.load, OFFSET.firstArgument),
    step(STEP.isEqual, processId, 0, 1),
    step(STEP.answer, ANSWER.allow),
    step(STEP.answer, ANSWER.notPermitted),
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
