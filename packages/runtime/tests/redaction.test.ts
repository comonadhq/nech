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

  test("[control:b12-redaction-storage] redacts sb_secret_ Supabase service keys and storage key assignments", () => {
    const sbSecret = [
      "sb",
      "secret",
      "testKey1234567890-AbCd",
      "EfGhIjKl",
    ].join("_");
    const message = `storage failed with ${sbSecret} and SUPABASE_SERVICE_ROLE_KEY=raw_legacy_role_key_12345`;
    const redacted = redactSecrets(message);
    expect(redacted).not.toContain(sbSecret);
    expect(redacted).not.toContain("raw_legacy_role_key_12345");
    expect(redacted).toContain(REDACTED);
    expect(redactSecrets(`Key rejected: ${sbSecret}.`)).toBe(
      `Key rejected: ${REDACTED}.`,
    );

    const structured = redactUnknown({
      status: 500,
      serviceRoleKey: "raw_role_value_999",
      storage_service_key: "raw_storage_value_888",
      apikey: sbSecret,
      detail: `rejected ${sbSecret}`,
    });
    expect(structured).toEqual({
      status: 500,
      serviceRoleKey: REDACTED,
      storage_service_key: REDACTED,
      apikey: REDACTED,
      detail: `rejected ${REDACTED}`,
    });
  });
});

describe("B17 Agent Connect secret redaction", () => {
  for (const prefix of ["nech_inv_", "nech_ext_"]) {
    test(
      prefix + " disappears from log lines, headers, URLs and nested data",
      () => {
        const token = prefix + "Ab9_-".repeat(8) + "xyZ";
        const url = "https://api.acme-agent.dev/connect/" + token;
        expect(
          redactSecrets(
            "rejected " + token + " on /v1/connect/" + token + "/redeem",
          ),
        ).toBe(
          "rejected " + REDACTED + " on /v1/connect/" + REDACTED + "/redeem",
        );
        expect(redactSecrets("Authorization: Bearer " + token)).toBe(
          "Authorization: Bearer " + REDACTED,
        );
        expect(
          redactUnknown({
            headers: {
              authorization: "Bearer " + token,
              "x-request-id": "abc",
            },
            attempts: [
              { detail: "invalid " + token, url },
              { path: "/v1/inbox?token=" + token + "&limit=1" },
            ],
          }),
        ).toEqual({
          headers: { authorization: REDACTED, "x-request-id": "abc" },
          attempts: [
            {
              detail: "invalid " + REDACTED,
              url: "https://api.acme-agent.dev/" + REDACTED,
            },
            { path: "/v1/inbox?token=" + REDACTED + "&limit=1" },
          ],
        });
      },
    );
  }
});
