import { openSync } from "node:fs";
import { drawFirstPicture } from "../src/picture-maker";

const useEachDescriptor = (): void => {
  try {
    for (;;) openSync("/dev/null", "r");
  } catch {
    return;
  }
};

useEachDescriptor();
const drawn = await drawFirstPicture();
await Bun.sleep(300);
process.stdout.write(JSON.stringify(drawn));
