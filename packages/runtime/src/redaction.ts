export const REDACTED = "[REDACTED]";
export const CIRCULAR = "[CIRCULAR]";
export const UNEXPECTED_EXCESS_PROPERTY_MESSAGE = "Expected no excess property";

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const HTTP_URL_PATTERN = /https?:\/\/[^\s"'<>)}\]]+/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC_PATTERN = /\bBasic\s+[A-Za-z0-9+/=]{4,}/gi;

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])/g,
  /\bvck_[A-Za-z0-9_-]+/g,
  /\bre_[A-Za-z0-9_]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /((?:[?&]|^)(?:token|secret|key|api[_-]?key|sig|signature|cap|auth|access_token|refresh_token|code|code_verifier|client_secret)=)([^&\s"'#]+)/gi,
  /\bwhsec_[A-Za-z0-9+/]{6,}={0,2}/gi,
  /\btr_(?:dev|prod|stg|test)_[A-Za-z0-9._-]{6,}/gi,
  /\bsb_secret_[A-Za-z0-9._-]{5,}[A-Za-z0-9_-]/gi,
  /\b(?!nech_secret_keys\b)(?:nech|sk|rk|xai|chatgpt|grok|sentinel)_[A-Za-z0-9._-]{5,}[A-Za-z0-9_-]/gi,
  /\bv1,[A-Za-z0-9+/]{16,}={0,2}/g,
  /:\/\/([^:@/\s]+):([^@/\s]+)@/g,
];

const SENSITIVE_KEY_PATTERN =
  /(?:x-upstash-|otel[-_]exporter[-_]otlp[-_]headers|sentry[-_](?:key|dsn)|authorization|token|secret|password|passwd|api[-_]?key|service[-_]?role[-_]?key|storage[-_]?service[-_]?key|signature|cookie|credential|code[-_]?verifier|pkce[-_]?verifier|auth[-_]?code|oauth[-_]?code)/i;

const SENSITIVE_ASSIGNMENT_KEY_PATTERN =
  /(?:x-upstash-|otel[-_]exporter[-_]otlp[-_]headers|sentry[-_](?:key|dsn)|svix-signature|webhook-signature|secret_token|secret|token|password|passwd|api[_-]?key|service[_-]?role[_-]?key|storage[_-]?service[_-]?key|authorization|code[_-]?verifier|pkce[_-]?verifier|auth[_-]?code|oauth[_-]?code)/i;

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactHttpUrls(input: string): string {
  return input.replace(HTTP_URL_PATTERN, (match) => {
    let end = match.length;
    while (end > 0) {
      const ch = match[end - 1];
      if (ch === "." || ch === "," || ch === ";") {
        end -= 1;
      } else {
        break;
      }
    }
    const candidate = match.slice(0, end);
    const suffix = match.slice(end);
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return `${REDACTED}${suffix}`;
      }
      const hasSensitivePart =
        parsed.username !== "" ||
        parsed.password !== "" ||
        (parsed.pathname !== "" && parsed.pathname !== "/") ||
        parsed.search !== "" ||
        parsed.hash !== "";
      if (!hasSensitivePart) {
        return match;
      }
      return `${parsed.protocol}//${parsed.host}/${REDACTED}${suffix}`;
    } catch {
      return `${REDACTED}${suffix}`;
    }
  });
}

function redactSensitiveAssignments(input: string): string {
  const keyPrefixPattern =
    /(?<![A-Za-z0-9_-])(?:(["'])([A-Za-z0-9_-]+)\1|([A-Za-z0-9_-]+))[ \t]*[:=][ \t]*/g;
  let cursor = 0;
  let out = "";
  let match = keyPrefixPattern.exec(input);

  while (match !== null) {
    const key = match[2] ?? match[3] ?? "";
    const valStart = keyPrefixPattern.lastIndex;
    if (
      !SENSITIVE_ASSIGNMENT_KEY_PATTERN.test(key) ||
      valStart >= input.length
    ) {
      match = keyPrefixPattern.exec(input);
      continue;
    }

    const firstChar = input[valStart];
    if (
      firstChar === "{" ||
      firstChar === "[" ||
      input.startsWith(`Bearer ${REDACTED}`, valStart) ||
      input.startsWith(`Basic ${REDACTED}`, valStart)
    ) {
      match = keyPrefixPattern.exec(input);
      continue;
    }

    if (firstChar === '"' || firstChar === "'") {
      let j = valStart + 1;
      while (j < input.length) {
        const ch = input[j];
        if (ch === "\\") {
          j += 2;
          continue;
        }
        if (ch === firstChar) {
          break;
        }
        j += 1;
      }
      if (j === valStart + 1) {
        match = keyPrefixPattern.exec(input);
        continue;
      }
      out += input.slice(cursor, valStart);
      if (j < input.length) {
        out += `${firstChar}${REDACTED}${firstChar}`;
        cursor = j + 1;
        keyPrefixPattern.lastIndex = j + 1;
      } else {
        out += `${firstChar}${REDACTED}`;
        cursor = input.length;
        keyPrefixPattern.lastIndex = input.length;
      }
      match = keyPrefixPattern.exec(input);
      continue;
    }

    const stopPattern =
      /^(?:NECH_SECRET_KEYS|OTEL[-_]EXPORTER[-_]OTLP[-_]HEADERS|SVIX[-_]SIGNATURE|WEBHOOK[-_]SIGNATURE)$/i.test(
        key,
      )
        ? /[\s"';}{]/
        : /[\s"',;}{&#]/;
    let j = valStart;
    while (j < input.length) {
      const ch = input[j];
      if (ch === undefined || stopPattern.test(ch)) {
        break;
      }
      j += 1;
    }
    if (j > valStart) {
      out += `${input.slice(cursor, valStart)}${REDACTED}`;
      cursor = j;
      keyPrefixPattern.lastIndex = j;
    }
    match = keyPrefixPattern.exec(input);
  }

  return cursor === 0 ? input : `${out}${input.slice(cursor)}`;
}

export function redactDestinationUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.protocol}//${parsed.host}/${REDACTED}`;
    }
  } catch {
    return REDACTED;
  }
  return REDACTED;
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
  output = redactHttpUrls(output);
  output = output.replace(BEARER_PATTERN, `Bearer ${REDACTED}`);
  output = output.replace(BASIC_PATTERN, `Basic ${REDACTED}`);
  output = redactSensitiveAssignments(output);
  for (const pattern of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, (match, firstGroup?: string) => {
      if (match.startsWith("://") && typeof firstGroup === "string") {
        return `://${firstGroup}:${REDACTED}@`;
      }
      if (
        typeof firstGroup === "string" &&
        (firstGroup.startsWith("?") ||
          firstGroup.startsWith("&") ||
          firstGroup.endsWith("="))
      ) {
        return `${firstGroup}${REDACTED}`;
      }
      return REDACTED;
    });
  }
  return output;
}

function redactUnknownWithSeen(
  value: unknown,
  extraSentinels: readonly string[] | undefined,
  seen: WeakSet<object>,
): unknown {
  if (typeof value === "string") {
    return redactSecrets(value, extraSentinels);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return CIRCULAR;
    }
    seen.add(value);
    const out = value.map((item) =>
      redactUnknownWithSeen(item, extraSentinels, seen),
    );
    seen.delete(value);
    return out;
  }
  if (isRecord(value)) {
    if (seen.has(value)) {
      return CIRCULAR;
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactUnknownWithSeen(entry, extraSentinels, seen);
      }
    }
    seen.delete(value);
    return out;
  }
  return value;
}

export function redactUnknown(
  value: unknown,
  extraSentinels?: readonly string[],
): unknown {
  return redactUnknownWithSeen(value, extraSentinels, new WeakSet<object>());
}
