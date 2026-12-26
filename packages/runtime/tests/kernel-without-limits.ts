import { dlopen, ptr } from "bun:ffi";
import { drawFirstPicture } from "../src/picture-maker";

const SECCOMP = 317;
const LOAD_CALL = [0x20, 0];
const IS_SECCOMP = [0x15 | (1 << 24), SECCOMP];
const NOT_PERMITTED = [0x06, 0x00050001];
const ALLOW = [0x06, 0x7fff0000];

const { symbols: libc } = dlopen("libc.so.6", {
  prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
  syscall: { args: ["i64", "u64", "u64", "ptr"], returns: "i64" },
});
const filter = new Uint32Array(
  [LOAD_CALL, IS_SECCOMP, NOT_PERMITTED, ALLOW].flat(),
);
const program = new BigUint64Array([4n, BigInt(ptr(filter))]);
const isSet =
  libc.prctl(38, 1, 0, 0, 0) === 0 &&
  Number(libc.syscall(SECCOMP, 1, 1, ptr(program))) === 0;
const [command, ...rest] = process.argv.slice(2);
if (command === undefined)
  process.stdout.write(
    JSON.stringify({ isSet, drawn: await drawFirstPicture() }),
  );
else {
  const { exitCode } = Bun.spawnSync([command, ...rest], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  process.exit(exitCode);
}
