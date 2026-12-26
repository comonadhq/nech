import { assertZeroAxeViolations, test } from "./support/harness";

test("[control:axe-after-motion] the check for accessibility reads the last colour of a change, and a spinner with no end does not hold it", async ({
  page,
}) => {
  await page.setContent(`<!doctype html>
    <html lang="en">
      <title>A change of colour</title>
      <style>
        body { background: white; }
        p { color: white; transition: color 1.5s linear; }
        .dark p { color: black; }
        i { animation: turn 1s linear infinite; }
        @keyframes turn { to { rotate: 360deg; } }
      </style>
      <main><h1>Colours</h1><p>The offer is ready</p><i></i></main>
    </html>`);
  await page.evaluate(() => document.body.classList.add("dark"));
  await assertZeroAxeViolations(page, "a text that changes its colour");
});
