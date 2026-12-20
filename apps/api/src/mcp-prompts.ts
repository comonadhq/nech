import type { ParticipantPrincipal } from "@nech/auth";
import {
  NECH_MCP_PROMPTS,
  resolveMcpPrompt as resolveDomainMcpPrompt,
  type McpPromptDefinition,
  type McpPromptError,
  type McpPromptRequest,
  type McpPromptResult,
  type OnboardingParticipantKind,
} from "@nech/domain";

export { NECH_MCP_PROMPTS };

export function resolveMcpPrompt(request: McpPromptRequest): McpPromptResult {
  return resolveDomainMcpPrompt(request);
}

export type McpPromptListResult =
  | { readonly ok: true; readonly value: readonly McpPromptDefinition[] }
  | { readonly ok: false; readonly error: McpPromptError };

export function toOnboardingParticipantKind(
  principal: ParticipantPrincipal,
): OnboardingParticipantKind {
  switch (principal.kind) {
    case "human":
      return "human";
    case "machine":
      return "agent";
    case "external-contact":
      return "external_contact";
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}

export function listMcpPromptsForPrincipal(
  principal: ParticipantPrincipal,
): McpPromptListResult {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        code: "forbidden",
        reason: "external contacts cannot access internal MCP prompts",
      },
    };
  }
  return { ok: true, value: NECH_MCP_PROMPTS };
}

export function getMcpPromptForPrincipal(
  principal: ParticipantPrincipal,
  name: string,
  args: Readonly<Record<string, unknown>> | undefined,
): McpPromptResult {
  return resolveMcpPrompt({
    principalKind: toOnboardingParticipantKind(principal),
    name,
    arguments: args,
  });
}
