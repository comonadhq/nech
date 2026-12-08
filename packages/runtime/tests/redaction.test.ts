import { describe, expect, test } from "bun:test";
import {
  generateOAuthToken,
  MCP_ACCESS_TOKEN_PREFIX,
  OAUTH_CODE_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
} from "@nech/auth";
import { REDACTED, redactSecrets, redactUnknown } from "../src/redaction";

describe("B10 OAuth 2.1 secret redaction", () => {
  test("[control:b10-redaction-oauth] redacts nech_oc_, nech_mcp_, nech_mrf_, snake_case and camelCase PKCE/OAuth keys, and form strings while keeping error code fields intact", () => {
    const code = generateOAuthToken(OAUTH_CODE_PREFIX).rawToken;
    const access = generateOAuthToken(MCP_ACCESS_TOKEN_PREFIX).rawToken;
    const refresh = generateOAuthToken(OAUTH_REFRESH_TOKEN_PREFIX).rawToken;
    const verifier = "vErIfIeR_1234567890abcdefghijklmnopqrstuvwxyz01234";

    const formBody = `grant_type=authorization_code&code=${code}&code_verifier=${verifier}&refresh_token=${refresh}&client_secret=super_secret_val`;
    const redactedForm = redactSecrets(formBody);
    expect(redactedForm).not.toContain(code);
    expect(redactedForm).not.toContain(verifier);
    expect(redactedForm).not.toContain(refresh);
    expect(redactedForm).not.toContain("super_secret_val");
    expect(redactedForm).toContain(`code=${REDACTED}`);
    expect(redactedForm).toContain(`code_verifier=${REDACTED}`);
    expect(redactedForm).toContain(`refresh_token=${REDACTED}`);
    expect(redactedForm).toContain(`client_secret=${REDACTED}`);

    const rawTokensLine = `issued ${code} and ${access} and ${refresh}`;
    expect(redactSecrets(rawTokensLine)).toBe(
      `issued ${REDACTED} and ${REDACTED} and ${REDACTED}`,
    );

    const relativeQuery = `/oauth/callback?code=opaque_auth_code_999&state=ok_state`;
    const redactedQuery = redactSecrets(relativeQuery);
    expect(redactedQuery).not.toContain("opaque_auth_code_999");
    expect(redactedQuery).toContain("state=ok_state");

    const structured = redactUnknown({
      code: "INVALID_INPUT",
      error: "invalid_grant",
      codeVerifier: verifier,
      code_verifier: verifier,
      pkceVerifier: verifier,
      authCode: "raw_code_1",
      oauth_code: "raw_code_2",
      refreshToken: refresh,
      refresh_token: refresh,
      clientSecret: "cs_value",
    });
    expect(structured).toEqual({
      code: "INVALID_INPUT",
      error: "invalid_grant",
      codeVerifier: REDACTED,
      code_verifier: REDACTED,
      pkceVerifier: REDACTED,
      authCode: REDACTED,
      oauth_code: REDACTED,
      refreshToken: REDACTED,
      refresh_token: REDACTED,
      clientSecret: REDACTED,
    });
  });
});
