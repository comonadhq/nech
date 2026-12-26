import { dlopen, linkSymbols, toArrayBuffer } from "bun:ffi";
import { limitThisProcess } from "../src/process-limits";

const PAGE = 4096;
const READ_WRITE_RUN = 7;
const PRIVATE_WITHOUT_FILE = 0x22;
const GETPID_OF_32_BIT = [0xb8, 20, 0, 0, 0, 0xcd, 0x80, 0xc3];
const GETPID_OF_X32 = 0x40000000 + 39;

const { symbols: libc } = dlopen("libc.so.6", {
  mmap: { args: ["u64", "u64", "i32", "i32", "i32", "i64"], returns: "ptr" },
  syscall: { args: ["i64"], returns: "i64" },
});

function callOf32Bit(): () => number {
  const page = libc.mmap(0, PAGE, READ_WRITE_RUN, PRIVATE_WITHOUT_FILE, -1, 0);
  if (page === null) throw new Error("no memory");
  new Uint8Array(toArrayBuffer(page, 0, PAGE)).set(GETPID_OF_32_BIT);
  const { symbols } = linkSymbols({
    getpid: { ptr: page, args: [], returns: "i32" },
  });
  return () => symbols.getpid();
}

const call =
  process.argv[2] === "32-bit"
    ? callOf32Bit()
    : () => Number(libc.syscall(GETPID_OF_X32));
call();
process.stdout.write(limitThisProcess());
await Bun.sleep(20);
call();
process.stdout.write(" and the call came back");
