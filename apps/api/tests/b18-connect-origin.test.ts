import { expect, test } from "bun:test";
import { parseApiOriginConfig, resolvePublicConnectOrigin } from "../src/oauth";

test("[control:b18-api-connect-origin] use the web origin only when configured and require it in production", () => {
  const api = { NECH_PUBLIC_API_URL: "https://api.nech.example" };
  for (const env of [api, { ...api, NECH_WEB_ORIGIN: "  " }]) {
    expect(
      resolvePublicConnectOrigin(env, parseApiOriginConfig(env, 3701)),
    ).toBe(api.NECH_PUBLIC_API_URL);
    expect(() =>
      parseApiOriginConfig({ ...env, NODE_ENV: "production" }, 3701),
    ).toThrow("NECH_WEB_ORIGIN is required in production");
  }
  const production = {
    ...api,
    NODE_ENV: "production",
    NECH_WEB_ORIGIN: "https://app.nech.example",
  };
  expect(
    resolvePublicConnectOrigin(
      production,
      parseApiOriginConfig(production, 3701),
    ),
  ).toBe("https://app.nech.example");
});
