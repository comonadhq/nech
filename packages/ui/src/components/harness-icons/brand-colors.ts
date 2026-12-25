import type { LinkIconId } from "@nech/contracts";

export function brandInk(color: string): string {
  return `light-dark(${color}, color-mix(in oklab, ${color} 40%, white))`;
}

export function brandTileStyle(theme: BrandIconTheme): {
  readonly color: string;
  readonly backgroundColor: string;
  readonly borderColor: string;
} {
  return {
    color: brandInk(theme.tileFg),
    backgroundColor: `light-dark(${theme.tileBg}, color-mix(in oklab, ${theme.tileFg} 30%, black))`,
    borderColor: `light-dark(${theme.tileBorder}, color-mix(in oklab, ${theme.tileFg} 60%, black))`,
  };
}

export interface BrandIconTheme {
  readonly inlineFg: string;
  readonly tileFg: string;
  readonly tileBg: string;
  readonly tileBorder: string;
}

const SLATE_NEUTRAL: BrandIconTheme = {
  inlineFg: "#475569",
  tileFg: "#334155",
  tileBg: "#F1F5F9",
  tileBorder: "#CBD5E1",
};

const OBSIDIAN_INK: BrandIconTheme = {
  inlineFg: "#18181B",
  tileFg: "#18181B",
  tileBg: "#F4F4F5",
  tileBorder: "#D4D4D8",
};

const ANTHROPIC_TERRACOTTA: BrandIconTheme = {
  inlineFg: "#B85332",
  tileFg: "#9A3F22",
  tileBg: "#FDF2EE",
  tileBorder: "#F3D3C7",
};

const GOOGLE_COBALT: BrandIconTheme = {
  inlineFg: "#1A56DB",
  tileFg: "#1E40AF",
  tileBg: "#EFF4FF",
  tileBorder: "#C7D7FE",
};

const MISTRAL_AMBER: BrandIconTheme = {
  inlineFg: "#B54708",
  tileFg: "#9A3B06",
  tileBg: "#FFF4E6",
  tileBorder: "#FAD6A5",
};

const GITLAB_VERMILION: BrandIconTheme = {
  inlineFg: "#B83B14",
  tileFg: "#9A300F",
  tileBg: "#FEF2EE",
  tileBorder: "#F9D0C4",
};

const DEEP_EMERALD: BrandIconTheme = {
  inlineFg: "#0F766E",
  tileFg: "#115E59",
  tileBg: "#ECFDF9",
  tileBorder: "#B9EAE0",
};

const DEEP_INDIGO: BrandIconTheme = {
  inlineFg: "#4338CA",
  tileFg: "#3730A3",
  tileBg: "#EEF2FF",
  tileBorder: "#C7D2FE",
};

const DEEP_VIOLET: BrandIconTheme = {
  inlineFg: "#6D28D9",
  tileFg: "#5B21B6",
  tileBg: "#F5F3FF",
  tileBorder: "#DDD6FE",
};

const DEEP_AZURE: BrandIconTheme = {
  inlineFg: "#0369A1",
  tileFg: "#075985",
  tileBg: "#F0F9FF",
  tileBorder: "#BAE6FD",
};

const DEEP_FOREST: BrandIconTheme = {
  inlineFg: "#157A4F",
  tileFg: "#11603E",
  tileBg: "#ECFDF5",
  tileBorder: "#B7EBD4",
};

const DEEP_CRIMSON: BrandIconTheme = {
  inlineFg: "#B91C1C",
  tileFg: "#991B1B",
  tileBg: "#FEF2F2",
  tileBorder: "#FECACA",
};

const DEEP_PLUM: BrandIconTheme = {
  inlineFg: "#86198F",
  tileFg: "#701A75",
  tileBg: "#FDF4FF",
  tileBorder: "#F0ABFC",
};

const DEEP_ROSE: BrandIconTheme = {
  inlineFg: "#BE185D",
  tileFg: "#9D174D",
  tileBg: "#FDF2F8",
  tileBorder: "#FBCFE8",
};

const DEEP_OCHRE: BrandIconTheme = {
  inlineFg: "#9A5B06",
  tileFg: "#7C4805",
  tileBg: "#FEF7E6",
  tileBorder: "#F7DCA0",
};

export const BRAND_ICON_THEMES = {
  acp: {
    inlineFg: "#334155",
    tileFg: "#1E293B",
    tileBg: "#F1F5F9",
    tileBorder: "#CBD5E1",
  },
  aider: DEEP_FOREST,
  amp: {
    inlineFg: "#B4371B",
    tileFg: "#962B13",
    tileBg: "#FEF2EE",
    tileBorder: "#F9CEC2",
  },
  anthropic: ANTHROPIC_TERRACOTTA,
  antigravity: {
    inlineFg: "#2546C7",
    tileFg: "#1E3A8A",
    tileBg: "#EEF2FF",
    tileBorder: "#C7D2FE",
  },
  auggie: DEEP_VIOLET,
  autohand: DEEP_AZURE,
  aws: {
    inlineFg: "#A85600",
    tileFg: "#8A4600",
    tileBg: "#FFF5E8",
    tileBorder: "#F8D5A8",
  },
  bob: DEEP_INDIGO,
  bolt: {
    inlineFg: "#026AA2",
    tileFg: "#065986",
    tileBg: "#F0F9FF",
    tileBorder: "#B9E6FE",
  },
  claude: ANTHROPIC_TERRACOTTA,
  "claude-agent": ANTHROPIC_TERRACOTTA,
  "claude-code": ANTHROPIC_TERRACOTTA,
  cline: {
    inlineFg: "#3B4EC4",
    tileFg: "#2E3DA3",
    tileBg: "#EFF2FF",
    tileBorder: "#C9D3FC",
  },
  cocode: {
    inlineFg: "#1D4ED8",
    tileFg: "#1E40AF",
    tileBg: "#EBF2FF",
    tileBorder: "#C7DBFF",
  },
  "codebuddy-code": DEEP_AZURE,
  codex: {
    inlineFg: "#0D7A5F",
    tileFg: "#0A604B",
    tileBg: "#ECF8F4",
    tileBorder: "#C5E9DE",
  },
  cohere: {
    inlineFg: "#39594D",
    tileFg: "#2A453B",
    tileBg: "#EEF5F2",
    tileBorder: "#C8DED6",
  },
  continue: DEEP_INDIGO,
  "cortex-code": {
    inlineFg: "#0B6FA4",
    tileFg: "#095782",
    tileBg: "#EDF8FE",
    tileBorder: "#BAE2F8",
  },
  "corust-agent": {
    inlineFg: "#A5431C",
    tileFg: "#873515",
    tileBg: "#FCF1EC",
    tileBorder: "#F2CFC0",
  },
  coze: DEEP_INDIGO,
  crewai: DEEP_CRIMSON,
  "crow-cli": OBSIDIAN_INK,
  cursor: OBSIDIAN_INK,
  custom: SLATE_NEUTRAL,
  deepagents: DEEP_EMERALD,
  deepseek: {
    inlineFg: "#3451D1",
    tileFg: "#2940AD",
    tileBg: "#EEF2FF",
    tileBorder: "#C7D2FE",
  },
  devin: {
    inlineFg: "#0D766E",
    tileFg: "#0B5D57",
    tileBg: "#ECFDF9",
    tileBorder: "#B8EAE0",
  },
  dify: {
    inlineFg: "#1C54D6",
    tileFg: "#1643AD",
    tileBg: "#EEF4FF",
    tileBorder: "#C6D8FE",
  },
  dimcode: DEEP_VIOLET,
  dirac: DEEP_INDIGO,
  "factory-droid": {
    inlineFg: "#B44B10",
    tileFg: "#923B0A",
    tileBg: "#FFF3EB",
    tileBorder: "#FAD2B8",
  },
  "fast-agent": DEEP_EMERALD,
  fx: DEEP_VIOLET,
  "gemini-cli": GOOGLE_COBALT,
  "github-copilot": {
    inlineFg: "#6E40C9",
    tileFg: "#5A32A3",
    tileBg: "#F5F0FF",
    tileBorder: "#DDD6FE",
  },
  "gitlab-duo": GITLAB_VERMILION,
  "glm-agent": {
    inlineFg: "#2C4FC9",
    tileFg: "#223EA3",
    tileBg: "#EEF2FF",
    tileBorder: "#C7D2FE",
  },
  goose: OBSIDIAN_INK,
  grok: OBSIDIAN_INK,
  "grok-build": OBSIDIAN_INK,
  harn: DEEP_OCHRE,
  "hermes-agent": DEEP_OCHRE,
  huggingface: {
    inlineFg: "#9A6300",
    tileFg: "#7A4E00",
    tileBg: "#FEF8E6",
    tileBorder: "#F7DF9C",
  },
  jetbrains: {
    inlineFg: "#C21D5C",
    tileFg: "#9E164A",
    tileBg: "#FDF2F6",
    tileBorder: "#F8CADB",
  },
  junie: DEEP_FOREST,
  kilo: DEEP_OCHRE,
  kimchi: DEEP_CRIMSON,
  "kimi-code": {
    inlineFg: "#1D4ED8",
    tileFg: "#1E3A8A",
    tileBg: "#EFF6FF",
    tileBorder: "#BFDBFE",
  },
  kiro: {
    inlineFg: "#6F3BD1",
    tileFg: "#5A2DAE",
    tileBg: "#F5F0FF",
    tileBorder: "#DDD0FA",
  },
  langchain: DEEP_EMERALD,
  langgraph: DEEP_EMERALD,
  lovable: DEEP_ROSE,
  manus: OBSIDIAN_INK,
  mastra: DEEP_INDIGO,
  "meta-ai": {
    inlineFg: "#0064E0",
    tileFg: "#0050B5",
    tileBg: "#EDF5FF",
    tileBorder: "#C2DDFF",
  },
  "minimax-code": DEEP_ROSE,
  "minion-code": DEEP_OCHRE,
  mistral: MISTRAL_AMBER,
  "mistral-vibe": MISTRAL_AMBER,
  muse: DEEP_PLUM,
  "muse-code": DEEP_PLUM,
  n8n: {
    inlineFg: "#C02B48",
    tileFg: "#9C2038",
    tileBg: "#FEF2F4",
    tileBorder: "#FBCAD3",
  },
  nova: DEEP_AZURE,
  ollama: OBSIDIAN_INK,
  openai: OBSIDIAN_INK,
  openclaw: DEEP_CRIMSON,
  opencode: OBSIDIAN_INK,
  openhands: DEEP_OCHRE,
  openrouter: DEEP_VIOLET,
  perplexity: {
    inlineFg: "#137A86",
    tileFg: "#0E5F69",
    tileBg: "#ECFAFC",
    tileBorder: "#BBE6EC",
  },
  pi: DEEP_INDIGO,
  poolside: DEEP_AZURE,
  "pydantic-ai": DEEP_ROSE,
  qoder: DEEP_FOREST,
  "qwen-code": {
    inlineFg: "#5B3FD1",
    tileFg: "#4830AB",
    tileBg: "#F3F0FF",
    tileBorder: "#D7CEFA",
  },
  replit: {
    inlineFg: "#B8470A",
    tileFg: "#963907",
    tileBg: "#FFF3EC",
    tileBorder: "#FAD2BC",
  },
  "roo-code": DEEP_VIOLET,
  sigit: DEEP_EMERALD,
  stakpak: DEEP_AZURE,
  "t3-code": OBSIDIAN_INK,
  trae: DEEP_FOREST,
  v0: OBSIDIAN_INK,
  vscode: {
    inlineFg: "#0066B8",
    tileFg: "#005091",
    tileBg: "#ECF6FF",
    tileBorder: "#BFDFFA",
  },
  vtcode: SLATE_NEUTRAL,
  warp: {
    inlineFg: "#0A7396",
    tileFg: "#085B77",
    tileBg: "#ECF9FD",
    tileBorder: "#BBE5F3",
  },
  windsurf: {
    inlineFg: "#0B7A75",
    tileFg: "#085E5A",
    tileBg: "#ECFDFB",
    tileBorder: "#BAEBE6",
  },
  xai: OBSIDIAN_INK,
  zed: {
    inlineFg: "#1D5CD6",
    tileFg: "#1648AD",
    tileBg: "#EEF4FF",
    tileBorder: "#C7DAFE",
  },
  zhipu: {
    inlineFg: "#2C4FC9",
    tileFg: "#223EA3",
    tileBg: "#EEF2FF",
    tileBorder: "#C7D2FE",
  },
  bun: {
    inlineFg: "#8C4B2D",
    tileFg: "#703A21",
    tileBg: "#FBF3EE",
    tileBorder: "#EDD4C6",
  },
  cloudflare: {
    inlineFg: "#B94A00",
    tileFg: "#963B00",
    tileBg: "#FFF3EB",
    tileBorder: "#FCD3B6",
  },
  discord: {
    inlineFg: "#4C56D6",
    tileFg: "#3C44B0",
    tileBg: "#EEF0FF",
    tileBorder: "#CFD4FC",
  },
  figma: {
    inlineFg: "#7B36E0",
    tileFg: "#6226BA",
    tileBg: "#F6F0FF",
    tileBorder: "#E0CEFF",
  },
  flydotio: {
    inlineFg: "#6D38C9",
    tileFg: "#5629A3",
    tileBg: "#F5F0FF",
    tileBorder: "#DCD0FA",
  },
  github: {
    inlineFg: "#24292F",
    tileFg: "#24292F",
    tileBg: "#F3F4F6",
    tileBorder: "#D0D7DE",
  },
  gitlab: GITLAB_VERMILION,
  globe: SLATE_NEUTRAL,
  google: GOOGLE_COBALT,
  linear: {
    inlineFg: "#4B55D6",
    tileFg: "#3B44B0",
    tileBg: "#EEF0FF",
    tileBorder: "#D1D5FA",
  },
  mail: SLATE_NEUTRAL,
  nextdotjs: OBSIDIAN_INK,
  notion: OBSIDIAN_INK,
  npm: DEEP_CRIMSON,
  postgresql: {
    inlineFg: "#2E5C8A",
    tileFg: "#23486E",
    tileBg: "#EFF5FB",
    tileBorder: "#C9DDF0",
  },
  react: {
    inlineFg: "#08769B",
    tileFg: "#065C7A",
    tileBg: "#ECFAFE",
    tileBorder: "#BAE6F5",
  },
  resend: OBSIDIAN_INK,
  sentry: {
    inlineFg: "#5B378C",
    tileFg: "#482A70",
    tileBg: "#F5F0FA",
    tileBorder: "#DECFEF",
  },
  stackoverflow: {
    inlineFg: "#B84D00",
    tileFg: "#943D00",
    tileBg: "#FFF4EC",
    tileBorder: "#FAD4B8",
  },
  stripe: {
    inlineFg: "#5445E5",
    tileFg: "#4234BF",
    tileBg: "#F1EFFF",
    tileBorder: "#D6D1FA",
  },
  supabase: {
    inlineFg: "#127A4E",
    tileFg: "#0E613E",
    tileBg: "#ECFDF5",
    tileBorder: "#B7EBD4",
  },
  tailwindcss: {
    inlineFg: "#0275A5",
    tileFg: "#025C82",
    tileBg: "#EDF9FE",
    tileBorder: "#B9E3F5",
  },
  typescript: {
    inlineFg: "#2B6BB0",
    tileFg: "#20548C",
    tileBg: "#EEF5FC",
    tileBorder: "#C5DDF4",
  },
  vercel: OBSIDIAN_INK,
  x: OBSIDIAN_INK,
  youtube: {
    inlineFg: "#C81E1E",
    tileFg: "#A31616",
    tileBg: "#FEF2F2",
    tileBorder: "#FECACA",
  },
} as const satisfies Readonly<Record<LinkIconId, BrandIconTheme>>;

export function getBrandIconTheme(id: LinkIconId): BrandIconTheme {
  return BRAND_ICON_THEMES[id];
}
