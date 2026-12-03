export const REDACTED = "[REDACTED]";
export const UNEXPECTED_EXCESS_PROPERTY_MESSAGE = "Expected no excess property";

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:nech|whsec|sk|rk|xai|chatgpt|grok|sentinel)_[A-Za-z0-9._-]{6,}\b/gi,
  /\bv1,[A-Za-z0-9+/=]{16,}\b/g,
  /:\/\/([^:@/\s]+):([^@/\s]+)@/g,
  /\b(secret|token|password|passwd|api[_-]?key|authorization)\s*[:=]\s*["']?([^\s"',;}{]+)["']?/gi,
];

const SENSITIVE_KEY_PATTERN =
  /(?:authorization|token|secret|password|passwd|api[-_]?key|signature|cookie|credential)/i;

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redactSecrets(
  input: string,
  extraSentinels?: readonly string[],
): string {
  let output = input;
  if (extraSentinels !== undefined) {
    for (const sentinel of extraSentinels) {
      if (sentinel.length >= 4) {
        output = output.replace(
          new RegExp(escapeRegExp(sentinel), "g"),
          REDACTED,
        );
      }
    }
  }
  for (const pattern of SECRET_VALUE_PATTERNS) {
    output = output.replace(
      pattern,
      (match, firstGroup?: string, secondGroup?: string) => {
        if (match.startsWith("://") && typeof firstGroup === "string") {
          return `://${firstGroup}:${REDACTED}@`;
        }
        if (/^bearer\s+/i.test(match)) {
          return `Bearer ${REDACTED}`;
        }
        if (
          typeof firstGroup === "string" &&
          typeof secondGroup === "string" &&
          /^(?:secret|token|password|passwd|api[_-]?key|authorization)$/i.test(
            firstGroup,
          )
        ) {
          return `${firstGroup}=${REDACTED}`;
        }
        return REDACTED;
      },
    );
  }
  return output;
}

export function redactUnknown(
  value: unknown,
  extraSentinels?: readonly string[],
): unknown {
  if (typeof value === "string") {
    return redactSecrets(value, extraSentinels);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactUnknown(item, extraSentinels));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactUnknown(entry, extraSentinels);
      }
    }
    return out;
  }
  return value;
}
