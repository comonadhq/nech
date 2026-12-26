import { drawFirstPicture } from "@nech/runtime";

const drawn = await drawFirstPicture();
if (drawn.ok) process.stdout.write("This image draws pictures here.\n");
else {
  process.stderr.write(`${drawn.error}\n`);
  process.exit(1);
}
