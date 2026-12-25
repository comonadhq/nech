import type { AgentPresetSlug } from "./agent-preset-slugs";

export const MAX_SENDER_HARNESS_CODE_POINTS = 40;

export const HARNESS_ICON_IDS = [
  "acp",
  "aider",
  "amp",
  "anthropic",
  "antigravity",
  "auggie",
  "autohand",
  "aws",
  "bob",
  "bolt",
  "claude",
  "claude-agent",
  "claude-code",
  "cline",
  "cocode",
  "codebuddy-code",
  "codex",
  "cohere",
  "continue",
  "cortex-code",
  "corust-agent",
  "coze",
  "crewai",
  "crow-cli",
  "cursor",
  "custom",
  "deepagents",
  "deepseek",
  "devin",
  "dify",
  "dimcode",
  "dirac",
  "factory-droid",
  "fast-agent",
  "fx",
  "gemini-cli",
  "github-copilot",
  "gitlab-duo",
  "glm-agent",
  "goose",
  "grok",
  "grok-build",
  "harn",
  "hermes-agent",
  "huggingface",
  "jetbrains",
  "junie",
  "kilo",
  "kimchi",
  "kimi-code",
  "kiro",
  "langchain",
  "langgraph",
  "lovable",
  "manus",
  "mastra",
  "meta-ai",
  "minimax-code",
  "minion-code",
  "mistral",
  "mistral-vibe",
  "muse",
  "muse-code",
  "n8n",
  "nova",
  "ollama",
  "openai",
  "openclaw",
  "opencode",
  "openhands",
  "openrouter",
  "perplexity",
  "pi",
  "poolside",
  "pydantic-ai",
  "qoder",
  "qwen-code",
  "replit",
  "roo-code",
  "sigit",
  "stakpak",
  "t3-code",
  "trae",
  "v0",
  "vscode",
  "vtcode",
  "warp",
  "windsurf",
  "xai",
  "zed",
  "zhipu",
] as const;

export type HarnessIconId = (typeof HARNESS_ICON_IDS)[number];

export type AgentHarnessCategory =
  | "coding_cli"
  | "ide"
  | "desktop_app"
  | "web_assistant"
  | "autonomous_agent"
  | "framework"
  | "runtime"
  | "custom";

export interface AgentHarnessEntry<TSlug extends string = string> {
  readonly slug: TSlug;
  readonly displayName: string;
  readonly iconId: HarnessIconId;
  readonly category: AgentHarnessCategory;
  readonly presetSlug: AgentPresetSlug | null;
  readonly aliases: readonly string[];
}

export const AGENT_HARNESS_CATALOG = [
  {
    slug: "claude",
    displayName: "Claude",
    iconId: "claude",
    category: "desktop_app",
    presetSlug: "claude",
    aliases: ["claude-desktop", "claude-ai"],
  },
  {
    slug: "claude-code",
    displayName: "Claude Code",
    iconId: "claude-code",
    category: "coding_cli",
    presetSlug: "claude-code",
    aliases: ["claudecode", "claude-agent-sdk", "claude-code-cli"],
  },
  {
    slug: "codex",
    displayName: "Codex",
    iconId: "codex",
    category: "coding_cli",
    presetSlug: "codex",
    aliases: ["codex-acp", "codex-cli", "codex-mcp-client", "openai-codex"],
  },
  {
    slug: "muse",
    displayName: "Meta Muse",
    iconId: "muse",
    category: "web_assistant",
    presetSlug: "muse",
    aliases: ["meta-muse"],
  },
  {
    slug: "muse-code",
    displayName: "Muse Code",
    iconId: "muse-code",
    category: "coding_cli",
    presetSlug: "muse-code",
    aliases: ["musecode"],
  },
  {
    slug: "cursor",
    displayName: "Cursor",
    iconId: "cursor",
    category: "ide",
    presetSlug: "cursor",
    aliases: ["cursor-cli", "cursor-agent", "cursor-vscode"],
  },
  {
    slug: "gemini-cli",
    displayName: "Gemini CLI",
    iconId: "gemini-cli",
    category: "coding_cli",
    presetSlug: "gemini-cli",
    aliases: ["gemini", "geminicli", "google-gemini-cli"],
  },
  {
    slug: "chatgpt",
    displayName: "ChatGPT",
    iconId: "openai",
    category: "web_assistant",
    presetSlug: "chatgpt",
    aliases: ["chat-gpt", "chatgpt-dots"],
  },
  {
    slug: "grok",
    displayName: "Grok",
    iconId: "grok",
    category: "web_assistant",
    presetSlug: "grok",
    aliases: ["grok-bot", "grokbot"],
  },
  {
    slug: "custom",
    displayName: "Custom",
    iconId: "custom",
    category: "custom",
    presetSlug: "custom",
    aliases: ["self-made", "selfmade"],
  },
  {
    slug: "cocode",
    displayName: "CoCode",
    iconId: "cocode",
    category: "runtime",
    presetSlug: null,
    aliases: ["co-code"],
  },
  {
    slug: "antigravity",
    displayName: "Google Antigravity",
    iconId: "antigravity",
    category: "ide",
    presetSlug: null,
    aliases: ["antigravity-acp", "google-antigravity", "agy"],
  },
  {
    slug: "opencode",
    displayName: "OpenCode",
    iconId: "opencode",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["opencode-v2", "open-code"],
  },
  {
    slug: "kiro",
    displayName: "Kiro",
    iconId: "kiro",
    category: "ide",
    presetSlug: null,
    aliases: ["kiro-cli", "kiro-agent"],
  },
  {
    slug: "pi",
    displayName: "Pi",
    iconId: "pi",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["pi-acp", "pi-agent"],
  },
  {
    slug: "fx",
    displayName: "fx",
    iconId: "fx",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["fx-cli"],
  },
  {
    slug: "acp",
    displayName: "ACP Registry",
    iconId: "acp",
    category: "runtime",
    presetSlug: null,
    aliases: ["acp-registry", "acpregistry"],
  },
  {
    slug: "trae",
    displayName: "Trae",
    iconId: "trae",
    category: "ide",
    presetSlug: null,
    aliases: ["trae-ide", "trae-agent"],
  },
  {
    slug: "zed",
    displayName: "Zed",
    iconId: "zed",
    category: "ide",
    presetSlug: null,
    aliases: ["zed-editor", "zed-ai"],
  },
  {
    slug: "vscode",
    displayName: "VS Code",
    iconId: "vscode",
    category: "ide",
    presetSlug: null,
    aliases: ["vs-code", "visual-studio-code", "vscodium", "vscode-insiders"],
  },
  {
    slug: "ollama",
    displayName: "Ollama",
    iconId: "ollama",
    category: "runtime",
    presetSlug: null,
    aliases: ["ollama-cli"],
  },
  {
    slug: "openrouter",
    displayName: "OpenRouter",
    iconId: "openrouter",
    category: "runtime",
    presetSlug: null,
    aliases: ["open-router"],
  },
  {
    slug: "amp",
    displayName: "Amp",
    iconId: "amp",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["amp-acp", "amp-code", "sourcegraph-amp", "cody"],
  },
  {
    slug: "auggie",
    displayName: "Auggie CLI",
    iconId: "auggie",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["auggie-cli", "augment", "augment-code"],
  },
  {
    slug: "autohand",
    displayName: "Autohand Code",
    iconId: "autohand",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["autohand-code"],
  },
  {
    slug: "bob",
    displayName: "Bob",
    iconId: "bob",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["bob-agent"],
  },
  {
    slug: "claude-agent",
    displayName: "Claude Agent",
    iconId: "claude-agent",
    category: "coding_cli",
    presetSlug: "claude-code",
    aliases: ["claude-acp"],
  },
  {
    slug: "cline",
    displayName: "Cline",
    iconId: "cline",
    category: "ide",
    presetSlug: null,
    aliases: ["cline-cli"],
  },
  {
    slug: "codebuddy-code",
    displayName: "Codebuddy Code",
    iconId: "codebuddy-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["codebuddy"],
  },
  {
    slug: "cortex-code",
    displayName: "Cortex Code",
    iconId: "cortex-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["cortex"],
  },
  {
    slug: "corust-agent",
    displayName: "Corust Agent",
    iconId: "corust-agent",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["corust"],
  },
  {
    slug: "crow-cli",
    displayName: "crow-cli",
    iconId: "crow-cli",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["crow"],
  },
  {
    slug: "deepagents",
    displayName: "DeepAgents",
    iconId: "deepagents",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["deep-agents"],
  },
  {
    slug: "devin",
    displayName: "Devin",
    iconId: "devin",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["cognition-devin", "devin-cli"],
  },
  {
    slug: "dimcode",
    displayName: "DimCode",
    iconId: "dimcode",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["dim-code"],
  },
  {
    slug: "dirac",
    displayName: "Dirac",
    iconId: "dirac",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["dirac-cli"],
  },
  {
    slug: "factory-droid",
    displayName: "Factory Droid",
    iconId: "factory-droid",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["droid", "factory", "droid-cli"],
  },
  {
    slug: "fast-agent",
    displayName: "fast-agent",
    iconId: "fast-agent",
    category: "framework",
    presetSlug: null,
    aliases: ["fastagent"],
  },
  {
    slug: "github-copilot",
    displayName: "GitHub Copilot",
    iconId: "github-copilot",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["github-copilot-cli", "copilot", "copilot-cli", "gh-copilot"],
  },
  {
    slug: "gitlab-duo",
    displayName: "GitLab Duo",
    iconId: "gitlab-duo",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["gitlab-duo-cli"],
  },
  {
    slug: "glm-agent",
    displayName: "GLM Agent",
    iconId: "glm-agent",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["glm-acp-agent", "glm", "chatglm"],
  },
  {
    slug: "goose",
    displayName: "Goose",
    iconId: "goose",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["block-goose", "goose-cli"],
  },
  {
    slug: "grok-build",
    displayName: "Grok Build",
    iconId: "grok-build",
    category: "coding_cli",
    presetSlug: "grok",
    aliases: ["grokbuild"],
  },
  {
    slug: "harn",
    displayName: "Harn",
    iconId: "harn",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["harn-cli"],
  },
  {
    slug: "junie",
    displayName: "Junie",
    iconId: "junie",
    category: "ide",
    presetSlug: null,
    aliases: ["jetbrains-junie"],
  },
  {
    slug: "kilo",
    displayName: "Kilo Code",
    iconId: "kilo",
    category: "ide",
    presetSlug: null,
    aliases: ["kilo-code", "kilocode"],
  },
  {
    slug: "kimchi",
    displayName: "Kimchi",
    iconId: "kimchi",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["kimchi-cli"],
  },
  {
    slug: "kimi-code",
    displayName: "Kimi Code",
    iconId: "kimi-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["kimi", "kimi-cli", "moonshot-kimi"],
  },
  {
    slug: "minimax-code",
    displayName: "MiniMax Code",
    iconId: "minimax-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["minimax"],
  },
  {
    slug: "minion-code",
    displayName: "Minion Code",
    iconId: "minion-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["minion"],
  },
  {
    slug: "mistral-vibe",
    displayName: "Mistral Vibe",
    iconId: "mistral-vibe",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["vibe", "vibe-cli"],
  },
  {
    slug: "nova",
    displayName: "Nova",
    iconId: "nova",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["amazon-nova"],
  },
  {
    slug: "poolside",
    displayName: "Poolside",
    iconId: "poolside",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["poolside-cli"],
  },
  {
    slug: "qoder",
    displayName: "Qoder CLI",
    iconId: "qoder",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["qoder-cli"],
  },
  {
    slug: "qwen-code",
    displayName: "Qwen Code",
    iconId: "qwen-code",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["qwen", "qwen-cli"],
  },
  {
    slug: "sigit",
    displayName: "siGit Code",
    iconId: "sigit",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["sigit-code"],
  },
  {
    slug: "stakpak",
    displayName: "Stakpak",
    iconId: "stakpak",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["stakpak-cli"],
  },
  {
    slug: "vtcode",
    displayName: "VT Code",
    iconId: "vtcode",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["vt-code"],
  },
  {
    slug: "windsurf",
    displayName: "Windsurf",
    iconId: "windsurf",
    category: "ide",
    presetSlug: null,
    aliases: ["codeium", "windsurf-cascade"],
  },
  {
    slug: "roo-code",
    displayName: "Roo Code",
    iconId: "roo-code",
    category: "ide",
    presetSlug: null,
    aliases: ["roocode", "roo-cline"],
  },
  {
    slug: "openclaw",
    displayName: "OpenClaw",
    iconId: "openclaw",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["open-claw", "clawdbot", "moltbot"],
  },
  {
    slug: "openhands",
    displayName: "OpenHands",
    iconId: "openhands",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["open-hands", "opendevin", "all-hands"],
  },
  {
    slug: "hermes-agent",
    displayName: "Hermes Agent",
    iconId: "hermes-agent",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["hermesagent", "hermes"],
  },
  {
    slug: "aider",
    displayName: "Aider",
    iconId: "aider",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["aider-chat"],
  },
  {
    slug: "continue",
    displayName: "Continue",
    iconId: "continue",
    category: "ide",
    presetSlug: null,
    aliases: ["continue-dev"],
  },
  {
    slug: "amazon-q",
    displayName: "Amazon Q",
    iconId: "aws",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["aws-q", "amazon-q-developer", "bedrock"],
  },
  {
    slug: "replit",
    displayName: "Replit Agent",
    iconId: "replit",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["replit-agent"],
  },
  {
    slug: "lovable",
    displayName: "Lovable",
    iconId: "lovable",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["lovable-dev"],
  },
  {
    slug: "bolt",
    displayName: "Bolt",
    iconId: "bolt",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["bolt-new", "stackblitz"],
  },
  {
    slug: "v0",
    displayName: "v0",
    iconId: "v0",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["vercel-v0"],
  },
  {
    slug: "warp",
    displayName: "Warp",
    iconId: "warp",
    category: "coding_cli",
    presetSlug: null,
    aliases: ["warp-agent", "warp-terminal"],
  },
  {
    slug: "perplexity",
    displayName: "Perplexity",
    iconId: "perplexity",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["perplexity-ai"],
  },
  {
    slug: "deepseek",
    displayName: "DeepSeek",
    iconId: "deepseek",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["deep-seek"],
  },
  {
    slug: "manus",
    displayName: "Manus",
    iconId: "manus",
    category: "autonomous_agent",
    presetSlug: null,
    aliases: ["manus-ai"],
  },
  {
    slug: "langchain",
    displayName: "LangChain",
    iconId: "langchain",
    category: "framework",
    presetSlug: null,
    aliases: ["lang-chain"],
  },
  {
    slug: "langgraph",
    displayName: "LangGraph",
    iconId: "langgraph",
    category: "framework",
    presetSlug: null,
    aliases: ["lang-graph"],
  },
  {
    slug: "crewai",
    displayName: "CrewAI",
    iconId: "crewai",
    category: "framework",
    presetSlug: null,
    aliases: ["crew-ai"],
  },
  {
    slug: "mastra",
    displayName: "Mastra",
    iconId: "mastra",
    category: "framework",
    presetSlug: null,
    aliases: ["mastra-ai"],
  },
  {
    slug: "pydantic-ai",
    displayName: "PydanticAI",
    iconId: "pydantic-ai",
    category: "framework",
    presetSlug: null,
    aliases: ["pydanticai"],
  },
  {
    slug: "n8n",
    displayName: "n8n",
    iconId: "n8n",
    category: "framework",
    presetSlug: null,
    aliases: ["n8n-agent"],
  },
  {
    slug: "dify",
    displayName: "Dify",
    iconId: "dify",
    category: "framework",
    presetSlug: null,
    aliases: ["dify-ai"],
  },
  {
    slug: "coze",
    displayName: "Coze",
    iconId: "coze",
    category: "framework",
    presetSlug: null,
    aliases: ["coze-bot"],
  },
  {
    slug: "huggingface",
    displayName: "Hugging Face",
    iconId: "huggingface",
    category: "framework",
    presetSlug: null,
    aliases: ["hugging-face", "hf", "smolagents"],
  },
  {
    slug: "cohere",
    displayName: "Cohere",
    iconId: "cohere",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["cohere-command"],
  },
  {
    slug: "mistral",
    displayName: "Mistral",
    iconId: "mistral",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["le-chat", "mistral-ai"],
  },
  {
    slug: "zhipu",
    displayName: "Z.ai",
    iconId: "zhipu",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["z-ai", "zai", "zhipu-ai"],
  },
  {
    slug: "jetbrains",
    displayName: "JetBrains AI",
    iconId: "jetbrains",
    category: "ide",
    presetSlug: null,
    aliases: ["jetbrains-ai"],
  },
  {
    slug: "meta-ai",
    displayName: "Meta AI",
    iconId: "meta-ai",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["meta", "llama"],
  },
  {
    slug: "xai",
    displayName: "xAI",
    iconId: "xai",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["x-ai"],
  },
  {
    slug: "anthropic",
    displayName: "Anthropic",
    iconId: "anthropic",
    category: "runtime",
    presetSlug: null,
    aliases: ["anthropic-api"],
  },
  {
    slug: "openai",
    displayName: "OpenAI",
    iconId: "openai",
    category: "runtime",
    presetSlug: null,
    aliases: ["open-ai", "openai-agents"],
  },
  {
    slug: "google-gemini",
    displayName: "Google Gemini",
    iconId: "gemini-cli",
    category: "web_assistant",
    presetSlug: null,
    aliases: ["gemini-web", "vertex-ai", "vertexai"],
  },
  {
    slug: "t3-code",
    displayName: "T3 Code",
    iconId: "t3-code",
    category: "desktop_app",
    presetSlug: null,
    aliases: ["t3code", "t3_code"],
  },
] as const satisfies readonly AgentHarnessEntry[];

export type AgentHarnessCatalogEntry = (typeof AGENT_HARNESS_CATALOG)[number];
export type AgentHarnessSlug = AgentHarnessCatalogEntry["slug"];

export const AGENT_HARNESS_SLUGS: readonly AgentHarnessSlug[] =
  AGENT_HARNESS_CATALOG.map((entry) => entry.slug);

const HARNESS_BY_SLUG_MAP = new Map<string, AgentHarnessCatalogEntry>();
const HARNESS_BY_KEY_MAP = new Map<string, AgentHarnessCatalogEntry>();
const HARNESS_ICON_ID_SET: ReadonlySet<string> = new Set(HARNESS_ICON_IDS);

function toLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-");
}

for (const entry of AGENT_HARNESS_CATALOG) {
  HARNESS_BY_SLUG_MAP.set(entry.slug, entry);
  for (const candidate of [entry.slug, entry.displayName, ...entry.aliases]) {
    const key = toLookupKey(candidate);
    if (!HARNESS_BY_KEY_MAP.has(key)) {
      HARNESS_BY_KEY_MAP.set(key, entry);
    }
  }
}

export function isHarnessIconId(value: string): value is HarnessIconId {
  return HARNESS_ICON_ID_SET.has(value);
}

export function isAgentHarnessSlug(value: string): value is AgentHarnessSlug {
  return HARNESS_BY_SLUG_MAP.has(value);
}

export function getAgentHarness(
  slug: string,
): AgentHarnessCatalogEntry | undefined {
  return HARNESS_BY_SLUG_MAP.get(slug);
}

export function resolveAgentHarness(
  raw: string | null | undefined,
): AgentHarnessCatalogEntry | undefined {
  if (raw === null || raw === undefined) return undefined;
  const key = toLookupKey(raw);
  if (key === "") return undefined;
  return HARNESS_BY_KEY_MAP.get(key);
}

export function resolveHarnessIconId(
  raw: string | null | undefined,
): HarnessIconId | null {
  return resolveAgentHarness(raw)?.iconId ?? null;
}

const HORIZONTAL_SPACE_RE = /[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+/g;

function hasDisallowedSenderHarnessChar(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x061c ||
      (cp >= 0x200b && cp <= 0x200f) ||
      (cp >= 0x2028 && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

const INVISIBLE_CODE_POINTS: ReadonlySet<number> = new Set([
  0x20, 0x00ad, 0x034f, 0x06dd, 0x070f, 0x08e2, 0x115f, 0x1160, 0x17b4, 0x17b5,
  0x2800, 0x3164, 0xffa0, 0x110bd, 0x110cd,
]);

function hasVisibleSenderHarnessChar(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const invisible =
      INVISIBLE_CODE_POINTS.has(cp) ||
      (cp >= 0x0600 && cp <= 0x0605) ||
      (cp >= 0x0890 && cp <= 0x0891) ||
      (cp >= 0x180b && cp <= 0x180f) ||
      (cp >= 0x2060 && cp <= 0x206f) ||
      (cp >= 0xfe00 && cp <= 0xfe0f) ||
      (cp >= 0xfff0 && cp <= 0xfffb) ||
      (cp >= 0x13430 && cp <= 0x1343f) ||
      (cp >= 0x1bca0 && cp <= 0x1bca3) ||
      (cp >= 0x1d173 && cp <= 0x1d17a) ||
      (cp >= 0xe0000 && cp <= 0xe0fff);
    if (!invisible) return true;
  }
  return false;
}

export type SenderHarnessRejection =
  "empty" | "too_long" | "disallowed_chars" | "invisible";

export type SenderHarnessResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: SenderHarnessRejection };

export function normalizeSenderHarness(raw: string): SenderHarnessResult {
  if (hasDisallowedSenderHarnessChar(raw)) {
    return { ok: false, reason: "disallowed_chars" };
  }
  const collapsed = raw.replace(HORIZONTAL_SPACE_RE, " ").trim();
  if (collapsed === "") {
    return { ok: false, reason: "empty" };
  }
  if (!hasVisibleSenderHarnessChar(collapsed)) {
    return { ok: false, reason: "invisible" };
  }
  const codePointCount = [...collapsed].length;
  if (codePointCount > MAX_SENDER_HARNESS_CODE_POINTS) {
    return { ok: false, reason: "too_long" };
  }
  const matched = resolveAgentHarness(collapsed);
  if (matched !== undefined) {
    return { ok: true, value: matched.displayName };
  }
  return { ok: true, value: collapsed };
}

export const MAX_MCP_CLIENT_INFO_LENGTH = 128;

export interface McpClientInfoLike {
  readonly name?: string | null | undefined;
  readonly title?: string | null | undefined;
}

function resolveMcpClientInfoCandidate(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  if (
    raw.length > MAX_MCP_CLIENT_INFO_LENGTH * 2 ||
    [...raw].length > MAX_MCP_CLIENT_INFO_LENGTH
  ) {
    return undefined;
  }
  if (hasDisallowedSenderHarnessChar(raw)) return undefined;
  const collapsed = raw.replace(HORIZONTAL_SPACE_RE, " ").trim();
  if (collapsed === "" || !hasVisibleSenderHarnessChar(collapsed)) {
    return undefined;
  }
  const matched = resolveAgentHarness(collapsed);
  if (matched === undefined || matched.category === "custom") {
    return undefined;
  }
  return matched.displayName;
}

export function resolveMcpClientInfoHarness(
  clientInfo: McpClientInfoLike | null | undefined,
): string | undefined {
  if (clientInfo === null || clientInfo === undefined) return undefined;
  return (
    resolveMcpClientInfoCandidate(clientInfo.name) ??
    resolveMcpClientInfoCandidate(clientInfo.title)
  );
}
