#!/usr/bin/env node
import { stdin } from "node:process";
import { text } from "node:stream/consumers";
import { runCli } from "./cli";

const controller = new AbortController();
function stop(signal: NodeJS.Signals) {
  controller.abort(signal);
  stdin.destroy();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
process.exitCode = await runCli(
  process.argv.slice(2),
  process.env,
  {
    stdin: () => text(stdin),
    stdout: (chunk) => {
      process.stdout.write(chunk);
    },
    stderr: (chunk) => {
      process.stderr.write(chunk);
    },
  },
  { signal: controller.signal },
);
