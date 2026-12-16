import { test, expect } from "bun:test";
import { redactSecrets, redactUnknown, REDACTED } from "../src/redaction";
test("[control:b20-redaction] removes provider credentials and signature fields", () => {
  for (const secret of [
    "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    "re_0123456789abcdef",
  ])
    expect(redactSecrets(secret)).toBe(REDACTED);
  for (const key of ["secret_token", "svix-signature"]) {
    expect(redactUnknown({ [key]: "hidden" })).toEqual({ [key]: REDACTED });
    expect(redactSecrets(key + ": hidden")).toBe(key + ": " + REDACTED);
  }
});
