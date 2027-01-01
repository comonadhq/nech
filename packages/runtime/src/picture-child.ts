import { LIMITS_REFUSED_CODE } from "./limits-refused-code";
import { limitThisProcess } from "./process-limits";

const QUALITIES = [80, 60, 40];
const SMALLER = [0.75, 0.5, 0.25];

async function shrink(
  bytes: Uint8Array,
  longestSide: number,
  maxPoints: number,
): Promise<Uint8Array> {
  return new Bun.Image(bytes, { maxPixels: maxPoints })
    .resize(longestSide, longestSide, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .png({ compressionLevel: 1 })
    .bytes();
}

async function makePicture(
  longestSide: number,
  maxPoints: number,
  maxBytes: number,
): Promise<Uint8Array | null> {
  await Bun.write("/proc/self/oom_score_adj", "1000").catch(() => undefined);
  if (limitThisProcess() === "refused") process.exit(LIMITS_REFUSED_CODE);
  const first = await shrink(await Bun.stdin.bytes(), longestSide, maxPoints);
  const { width, height } = await new Bun.Image(first).metadata();
  for (const share of [1, ...SMALLER]) {
    const drawn =
      share === 1
        ? first
        : await shrink(
            first,
            Math.max(1, Math.round(Math.max(width, height) * share)),
            maxPoints,
          );
    for (const quality of QUALITIES) {
      const picture = await new Bun.Image(drawn).webp({ quality }).bytes();
      if (picture.length <= maxBytes) return picture;
    }
  }
  return null;
}

const [longestSide, maxPoints, maxBytes] = process.argv.slice(2).map(Number);
if (
  longestSide === undefined ||
  maxPoints === undefined ||
  maxBytes === undefined
) {
  process.exit(2);
}
void makePicture(longestSide, maxPoints, maxBytes)
  .then(async (picture) => {
    if (picture === null) process.exit(1);
    await Bun.write(Bun.stdout, picture);
  })
  .catch(() => process.exit(1));
