import type { HarnessIconId } from "./harness-catalog";

export const SITE_ICON_IDS = [
  "bun",
  "cloudflare",
  "discord",
  "figma",
  "flydotio",
  "github",
  "gitlab",
  "globe",
  "google",
  "linear",
  "mail",
  "nextdotjs",
  "notion",
  "npm",
  "postgresql",
  "react",
  "resend",
  "sentry",
  "stackoverflow",
  "stripe",
  "supabase",
  "tailwindcss",
  "typescript",
  "vercel",
  "x",
  "youtube",
] as const;

export type SiteIconId = (typeof SITE_ICON_IDS)[number];
export type LinkIconId = HarnessIconId | SiteIconId;

const SITE_ICON_ID_SET: ReadonlySet<string> = new Set(SITE_ICON_IDS);

export function isSiteIconId(value: string): value is SiteIconId {
  return SITE_ICON_ID_SET.has(value);
}

const LINK_HOST_ICON_MAP: ReadonlyMap<string, LinkIconId> = new Map<
  string,
  LinkIconId
>(
  Object.entries({
    "t3.codes": "t3-code",
    "t3.chat": "t3-code",
    "cohere.com": "cohere",
    "cohere.ai": "cohere",
    "resend.com": "resend",
    "claude.ai": "claude",
    "claude.com": "claude",
    "anthropic.com": "anthropic",
    "openai.com": "openai",
    "chatgpt.com": "openai",
    "cursor.com": "cursor",
    "cursor.sh": "cursor",
    "zed.dev": "zed",
    "visualstudio.com": "vscode",
    "code.visualstudio.com": "vscode",
    "cocode.sh": "cocode",
    "antigravity.google": "antigravity",
    "gemini.google.com": "gemini-cli",
    "ai.google.dev": "gemini-cli",
    "opencode.ai": "opencode",
    "kiro.dev": "kiro",
    "trae.ai": "trae",
    "windsurf.com": "windsurf",
    "codeium.com": "windsurf",
    "warp.dev": "warp",
    "jetbrains.com": "jetbrains",
    "aider.chat": "aider",
    "continue.dev": "continue",
    "devin.ai": "devin",
    "cognition.ai": "devin",
    "ampcode.com": "amp",
    "cline.bot": "cline",
    "kilocode.ai": "kilo",
    "roocode.com": "roo-code",
    "openhands.dev": "openhands",
    "all-hands.dev": "openhands",
    "openclaw.ai": "openclaw",
    "manus.im": "manus",
    "crewai.com": "crewai",
    "mastra.ai": "mastra",
    "pydantic.dev": "pydantic-ai",
    "langchain.com": "langchain",
    "langgraph.com": "langgraph",
    "n8n.io": "n8n",
    "dify.ai": "dify",
    "coze.com": "coze",
    "huggingface.co": "huggingface",
    "ollama.com": "ollama",
    "openrouter.ai": "openrouter",
    "perplexity.ai": "perplexity",
    "deepseek.com": "deepseek",
    "mistral.ai": "mistral",
    "replit.com": "replit",
    "v0.dev": "v0",
    "v0.app": "v0",
    "lovable.dev": "lovable",
    "bolt.new": "bolt",
    "stackblitz.com": "bolt",
    "grok.com": "grok",
    "x.ai": "xai",
    "meta.ai": "meta-ai",
    "llama.com": "meta-ai",
    "aws.amazon.com": "aws",
    "agentclientprotocol.com": "acp",
    "kimi.com": "kimi-code",
    "moonshot.ai": "kimi-code",
    "minimax.io": "minimax-code",
    "qwen.ai": "qwen-code",
    "z.ai": "zhipu",
    "bigmodel.cn": "zhipu",
    "poolside.ai": "poolside",
    "factory.ai": "factory-droid",
    "stakpak.dev": "stakpak",
    "augmentcode.com": "auggie",
    "qoder.com": "qoder",
    "github.com": "github",
    "github.io": "github",
    "gitlab.com": "gitlab",
    "linear.app": "linear",
    "figma.com": "figma",
    "vercel.com": "vercel",
    "supabase.com": "supabase",
    "cloudflare.com": "cloudflare",
    "stripe.com": "stripe",
    "notion.so": "notion",
    "notion.site": "notion",
    "discord.com": "discord",
    "discord.gg": "discord",
    "x.com": "x",
    "twitter.com": "x",
    "youtube.com": "youtube",
    "youtu.be": "youtube",
    "npmjs.com": "npm",
    "bun.sh": "bun",
    "bun.com": "bun",
    "nextjs.org": "nextdotjs",
    "react.dev": "react",
    "typescriptlang.org": "typescript",
    "tailwindcss.com": "tailwindcss",
    "postgresql.org": "postgresql",
    "fly.io": "flydotio",
    "sentry.io": "sentry",
    "stackoverflow.com": "stackoverflow",
    "google.com": "google",
  } satisfies Readonly<Record<string, LinkIconId>>),
);

interface ParsedUrlLike {
  readonly hostname: string;
}

declare const URL: new (input: string) => ParsedUrlLike;

function trimTrailingDots(hostname: string): string {
  let end = hostname.length;
  while (end > 0 && hostname[end - 1] === ".") {
    end -= 1;
  }
  return end === hostname.length ? hostname : hostname.slice(0, end);
}

export function resolveLinkIconId(href: string): LinkIconId {
  const trimmed = href.trim();
  if (/^mailto:/i.test(trimmed)) {
    return "mail";
  }
  let hostname: string;
  try {
    hostname = trimTrailingDots(new URL(trimmed).hostname.toLowerCase());
  } catch {
    return "globe";
  }
  if (hostname === "") {
    return "globe";
  }
  const direct = LINK_HOST_ICON_MAP.get(hostname);
  if (direct !== undefined) {
    return direct;
  }
  const parts = hostname.split(".");
  for (let i = 1; i < parts.length - 1; i += 1) {
    const suffix = parts.slice(i).join(".");
    const matched = LINK_HOST_ICON_MAP.get(suffix);
    if (matched !== undefined) {
      return matched;
    }
  }
  return "globe";
}
