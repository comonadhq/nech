export const AGENT_PRESET_SLUGS = [
  "claude",
  "claude-code",
  "codex",
  "muse",
  "muse-code",
  "cursor",
  "gemini-cli",
  "chatgpt",
  "grok",
  "custom",
] as const;

export type AgentPresetSlug = (typeof AGENT_PRESET_SLUGS)[number];

const PRESET_SLUG_SET: ReadonlySet<string> = new Set(AGENT_PRESET_SLUGS);

export function isAgentPresetSlug(value: string): value is AgentPresetSlug {
  return PRESET_SLUG_SET.has(value);
}
