import { expect, test } from "bun:test";

test("[control:phone-safe-edges] each safe edge follows the device and falls back to zero", async () => {
  const styles = await Bun.file(
    new URL("../src/styles/ui.css", import.meta.url),
  ).text();
  for (const edge of ["top", "right", "bottom", "left"]) {
    expect(styles).toContain(
      `--nech-safe-${edge}: env(safe-area-inset-${edge}, 0px)`,
    );
  }
});
