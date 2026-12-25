import {
  darkColorTokens,
  designTokens,
  TALL_WINDOW_MEDIA_QUERY,
  TOUCH_MEDIA_QUERY,
  touchSizeTokens,
} from "./tokens";

function toKebabCase(value: string): string {
  return value.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`);
}

export function renderDesignTokensCss(): string {
  const rootVars: string[] = [];
  const themeVars: string[] = [];

  for (const [key, val] of Object.entries(designTokens.color)) {
    const cssName = toKebabCase(key);
    rootVars.push(`  --nech-color-${cssName}: ${val};`);
    themeVars.push(`  --color-${cssName}: var(--nech-color-${cssName});`);
  }

  for (const [key, val] of Object.entries(designTokens.font)) {
    const cssName = toKebabCase(key);
    rootVars.push(`  --nech-font-${cssName}: ${val};`);
    themeVars.push(`  --font-${cssName}: var(--nech-font-${cssName});`);
  }

  for (const [key, val] of Object.entries(designTokens.radius)) {
    const cssName = toKebabCase(key);
    rootVars.push(`  --nech-radius-${cssName}: ${val};`);
    themeVars.push(`  --radius-${cssName}: var(--nech-radius-${cssName});`);
  }

  for (const [key, val] of Object.entries(designTokens.spacing)) {
    const cssName = toKebabCase(key);
    rootVars.push(`  --nech-space-${cssName}: ${val};`);
    themeVars.push(`  --spacing-${cssName}: var(--nech-space-${cssName});`);
  }

  for (const [key, val] of Object.entries(designTokens.size)) {
    rootVars.push(`  --nech-size-${toKebabCase(key)}: ${val};`);
  }

  for (const [key, val] of Object.entries(designTokens.shadow)) {
    const cssName = toKebabCase(key);
    rootVars.push(`  --nech-shadow-${cssName}: ${val};`);
    themeVars.push(`  --shadow-${cssName}: var(--nech-shadow-${cssName});`);
  }

  const darkVars = Object.entries(darkColorTokens).map(
    ([key, value]) => `--nech-color-${toKebabCase(key)}: ${value};`,
  );

  const touchVars = Object.entries(touchSizeTokens).map(
    ([key, value]) => `    --nech-size-${toKebabCase(key)}: ${value};`,
  );

  return [
    ":root {",
    ...rootVars,
    "}",
    "",
    `@media ${TOUCH_MEDIA_QUERY} {`,
    "  :root {",
    ...touchVars,
    "  }",
    "}",
    "",
    "@custom-variant touch {",
    `  @media ${TOUCH_MEDIA_QUERY} {`,
    "    @slot;",
    "  }",
    "}",
    "",
    "@custom-variant tall {",
    `  @media ${TALL_WINDOW_MEDIA_QUERY} {`,
    "    @slot;",
    "  }",
    "}",
    "",
    '[data-color-scheme="light"] {',
    "  color-scheme: light;",
    "}",
    "",
    '[data-color-scheme="dark"] {',
    "  color-scheme: dark;",
    ...darkVars.map((line) => `  ${line}`),
    "}",
    "",
    "@media (prefers-color-scheme: dark) {",
    '  [data-color-scheme="system"] {',
    "    color-scheme: dark;",
    ...darkVars.map((line) => `    ${line}`),
    "  }",
    "}",
    "",
    "@theme inline {",
    ...themeVars,
    "}",
    "",
  ].join("\n");
}
