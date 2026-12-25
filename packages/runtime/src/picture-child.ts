async function makePicture(longestSide: number, maxPoints: number) {
  await Bun.write("/proc/self/oom_score_adj", "1000").catch(() => undefined);
  const picture = await new Bun.Image(await Bun.stdin.bytes(), {
    maxPixels: maxPoints,
  })
    .resize(longestSide, longestSide, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .bytes();
  await Bun.write(Bun.stdout, picture);
}

const [longestSide, maxPoints] = process.argv.slice(2).map(Number);
if (longestSide === undefined || maxPoints === undefined) process.exit(2);
void makePicture(longestSide, maxPoints).catch(() => process.exit(1));
