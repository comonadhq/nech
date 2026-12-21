import { describe, expect, test } from "bun:test";
import { PARTICIPANT_SCOPES } from "@nech/auth";
import {
  CIMD_DEFAULT_CACHE_TTL_SECONDS,
  CIMD_MAX_CACHE_TTL_SECONDS,
  computeCimdCacheExpiry,
  decideCimdLookupAction,
  formatOAuthClientIdentifier,
  parseOAuthClientIdentifier,
  validateCimdMetadataDocument,
} from "../src";

const VALID_CIMD_URL = "https://client.partner.com/oauth/client-metadata.json";
const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("OAuth CIMD domain rules", () => {
  test("[control:cimd-ssrf-and-url] parseOAuthClientIdentifier distinguishes DCR UUIDs from strict public HTTPS CIMD URLs", () => {
    const dcr = parseOAuthClientIdentifier(VALID_UUID);
    expect(dcr.ok).toBe(true);
    if (!dcr.ok || dcr.value.kind !== "dcr") {
      throw new Error("expected DCR client identifier");
    }
    expect(String(dcr.value.clientId)).toBe(VALID_UUID);
    expect(formatOAuthClientIdentifier(dcr.value)).toBe(VALID_UUID);

    const cimd = parseOAuthClientIdentifier(VALID_CIMD_URL);
    expect(cimd).toEqual({
      ok: true,
      value: {
        kind: "cimd",
        clientIdUri: VALID_CIMD_URL,
        hostname: "client.partner.com",
      },
    });
    if (cimd.ok) {
      expect(formatOAuthClientIdentifier(cimd.value)).toBe(VALID_CIMD_URL);
    }

    for (const bad of [
      "",
      "not-a-uuid",
      "http://client.partner.com/oauth/client.json",
      "https://CLIENT.partner.com/oauth/client.json",
      "https://client.partner.com",
      "https://client.partner.com/",
      "https://client.partner.com:443/oauth/client.json",
      "https://client.partner.com/oauth/../client.json",
      "https://client.partner.com/oauth/%2e%2e/client.json",
      "https://client.partner.com/oauth/client.json?bust=1",
      "https://client.partner.com/oauth/client.json#frag",
      "https://127.0.0.1/oauth/client.json",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/oauth/client.json",
      "https://localhost/oauth/client.json",
      "https://service.local/oauth/client.json",
      "https://app.internal/oauth/client.json",
    ]) {
      expect(parseOAuthClientIdentifier(bad).ok).toBe(false);
    }
  });

  test("[control:cimd-document-and-cache] validateCimdMetadataDocument enforces exact client_id equality, public PKCE auth none, valid redirects, and metadata URLs", () => {
    const minimal = validateCimdMetadataDocument({
      expectedClientIdUri: VALID_CIMD_URL,
      document: {
        client_id: VALID_CIMD_URL,
        client_name: "Partner MCP Host",
        redirect_uris: ["https://client.partner.com/oauth/callback"],
      },
    });
    expect(minimal).toEqual({
      ok: true,
      value: {
        clientIdUri: VALID_CIMD_URL,
        hostname: "client.partner.com",
        clientName: "Partner MCP Host",
        redirectUris: ["https://client.partner.com/oauth/callback"],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        tokenEndpointAuthMethod: "none",
        scopes: [...PARTICIPANT_SCOPES],
        logoUri: null,
        clientUri: null,
        policyUri: null,
        tosUri: null,
      },
    });

    const full = validateCimdMetadataDocument({
      expectedClientIdUri: VALID_CIMD_URL,
      document: {
        client_id: VALID_CIMD_URL,
        client_name: "  Full Partner  ",
        redirect_uris: [
          "http://127.0.0.1/callback",
          "cursor://anysphere.cursor-mcp/oauth/callback",
        ],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "messages:read messages:send",
        logo_uri: "https://cdn.partner.com/logo.png",
        client_uri: "https://partner.com",
        policy_uri: "https://partner.com/legal#privacy",
        tos_uri: "https://partner.com/terms",
      },
    });
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.value.clientName).toBe("Full Partner");
      expect(full.value.grantTypes).toEqual(["authorization_code"]);
      expect(full.value.scopes).toEqual(["messages:read", "messages:send"]);
      expect(full.value.logoUri).toBe("https://cdn.partner.com/logo.png");
      expect(full.value.policyUri).toBe("https://partner.com/legal#privacy");
    }

    const baseDoc = {
      client_id: VALID_CIMD_URL,
      client_name: "Partner",
      redirect_uris: ["https://client.partner.com/cb"],
    };
    const invalidDocs: readonly unknown[] = [
      null,
      [],
      {
        ...baseDoc,
        client_id: "https://client.partner.com/oauth/other.json",
      },
      { ...baseDoc, client_id: `${VALID_CIMD_URL} ` },
      { ...baseDoc, client_secret: "secret_123" },
      { ...baseDoc, token_endpoint_auth_method: "client_secret_basic" },
      { ...baseDoc, token_endpoint_auth_method: "client_secret_post" },
      { ...baseDoc, token_endpoint_auth_method: "private_key_jwt" },
      { ...baseDoc, token_endpoint_auth_method: null },
      { ...baseDoc, client_name: "   " },
      { ...baseDoc, client_name: "Bad\u0085Name" },
      { ...baseDoc, redirect_uris: [] },
      { ...baseDoc, redirect_uris: ["http://partner.com/cb"] },
      {
        ...baseDoc,
        redirect_uris: [
          "https://client.partner.com/cb",
          "https://client.partner.com/cb",
        ],
      },
      { ...baseDoc, grant_types: ["refresh_token"] },
      { ...baseDoc, grant_types: ["client_credentials"] },
      { ...baseDoc, response_types: ["token"] },
      { ...baseDoc, scope: "admin:all" },
      { ...baseDoc, scope: 123 },
      { ...baseDoc, logo_uri: null },
      { ...baseDoc, logo_uri: "https://cdn.partner.com/logo.png#frag" },
      { ...baseDoc, client_uri: "http://partner.com" },
      { ...baseDoc, policy_uri: "https://127.0.0.1/privacy" },
      { ...baseDoc, tos_uri: "https://service.local/tos" },
    ];
    for (const document of invalidDocs) {
      expect(
        validateCimdMetadataDocument({
          expectedClientIdUri: VALID_CIMD_URL,
          document,
        }).ok,
      ).toBe(false);
    }
  });

  test("[control:cimd-cache-policy] computeCimdCacheExpiry and decideCimdLookupAction enforce RFC 9111 precedence, bounds, and no-store isolation", () => {
    const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);

    const noStore = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "cache-control": "public, max-age=3600, no-store, s-maxage=7200",
        etag: '"v1"',
        "last-modified": "Sun, 20 Dec 2026 11:00:00 GMT",
        expires: "Mon, 21 Dec 2026 12:00:00 GMT",
      },
    });
    expect(noStore).toEqual({
      mode: "no_store",
      freshnessSource: "no_store",
      ttlSeconds: 0,
      reusableMaxAgeSeconds: null,
      cachedAt: new Date(nowMs),
      expiresAt: new Date(nowMs),
      etag: null,
      lastModified: null,
    });

    const noCache = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "Cache-Control": 'public, no-cache, max-age="3600"',
        ETag: 'W/"abc"',
      },
    });
    expect(noCache).toEqual({
      mode: "revalidate",
      freshnessSource: "revalidate_directive",
      ttlSeconds: 0,
      reusableMaxAgeSeconds: 0,
      cachedAt: new Date(nowMs),
      expiresAt: new Date(nowMs),
      etag: 'W/"abc"',
      lastModified: null,
    });

    const sMaxAgeWins = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "cache-control": "max-age=60, s-maxage=600",
        age: "120",
        expires: "Mon, 21 Dec 2026 12:00:00 GMT",
      },
    });
    expect(sMaxAgeWins.mode).toBe("cacheable");
    expect(sMaxAgeWins.ttlSeconds).toBe(480);
    expect(sMaxAgeWins.expiresAt.getTime()).toBe(nowMs + 480_000);

    const clampedMax = computeCimdCacheExpiry({
      nowMs,
      headers: { "cache-control": "max-age=999999" },
    });
    expect(clampedMax.mode).toBe("cacheable");
    expect(clampedMax.ttlSeconds).toBe(CIMD_MAX_CACHE_TTL_SECONDS);

    const ageSubtractedBeforeCap = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "cache-control": "max-age=172800",
        age: "43200",
      },
    });
    expect(ageSubtractedBeforeCap.mode).toBe("cacheable");
    expect(ageSubtractedBeforeCap.ttlSeconds).toBe(CIMD_MAX_CACHE_TTL_SECONDS);

    const hugeAgeExpires = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "cache-control": "max-age=172800",
        age: "200000",
      },
    });
    expect(hugeAgeExpires.mode).toBe("revalidate");
    expect(hugeAgeExpires.ttlSeconds).toBe(0);

    const malformedMaxAge = computeCimdCacheExpiry({
      nowMs,
      headers: { "cache-control": "max-age=abc" },
    });
    expect(malformedMaxAge.mode).toBe("revalidate");
    expect(malformedMaxAge.ttlSeconds).toBe(0);

    const expiresFuture = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs + 900_000).toUTCString() },
    });
    expect(expiresFuture.mode).toBe("cacheable");
    expect(expiresFuture.ttlSeconds).toBe(900);
    expect(expiresFuture.reusableMaxAgeSeconds).toBeNull();

    const expiresZero = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: "0" },
    });
    expect(expiresZero.mode).toBe("revalidate");
    expect(expiresZero.ttlSeconds).toBe(0);
    expect(expiresZero.reusableMaxAgeSeconds).toBeNull();

    const defaultTtl = computeCimdCacheExpiry({ nowMs, headers: {} });
    expect(defaultTtl.mode).toBe("cacheable");
    expect(defaultTtl.freshnessSource).toBe("default");
    expect(defaultTtl.ttlSeconds).toBe(CIMD_DEFAULT_CACHE_TTL_SECONDS);
    expect(defaultTtl.reusableMaxAgeSeconds).toBeNull();

    const preservedRevalidate = computeCimdCacheExpiry({
      nowMs,
      headers: {},
      previousPolicy: {
        kind: "revalidate",
        etag: '"nc-1"',
        lastModified: null,
      },
    });
    expect(preservedRevalidate).toEqual({
      mode: "revalidate",
      freshnessSource: "revalidate_directive",
      ttlSeconds: 0,
      reusableMaxAgeSeconds: 0,
      cachedAt: new Date(nowMs),
      expiresAt: new Date(nowMs),
      etag: '"nc-1"',
      lastModified: null,
    });

    const preservedMaxAge = computeCimdCacheExpiry({
      nowMs,
      headers: { age: "60" },
      previousPolicy: {
        kind: "max_age",
        maxAgeSeconds: 900,
        etag: '"v1"',
        lastModified: "Sun, 20 Dec 2026 11:00:00 GMT",
      },
    });
    expect(preservedMaxAge.mode).toBe("cacheable");
    expect(preservedMaxAge.ttlSeconds).toBe(840);
    expect(preservedMaxAge.reusableMaxAgeSeconds).toBe(900);
    expect(preservedMaxAge.etag).toBe('"v1"');
    expect(preservedMaxAge.lastModified).toBe("Sun, 20 Dec 2026 11:00:00 GMT");

    const preservedExpiredAbsolute = computeCimdCacheExpiry({
      nowMs: nowMs + 1_200_000,
      headers: {},
      previousPolicy: {
        kind: "expires",
        expiresAt: new Date(nowMs + 900_000),
        etag: '"exp-1"',
        lastModified: null,
      },
    });
    expect(preservedExpiredAbsolute.mode).toBe("revalidate");
    expect(preservedExpiredAbsolute.ttlSeconds).toBe(0);
    expect(preservedExpiredAbsolute.reusableMaxAgeSeconds).toBeNull();
    expect(preservedExpiredAbsolute.etag).toBe('"exp-1"');

    const preservedFutureAbsolute = computeCimdCacheExpiry({
      nowMs: nowMs + 300_000,
      headers: {},
      previousPolicy: {
        kind: "expires",
        expiresAt: new Date(nowMs + 900_000),
        etag: '"exp-1"',
        lastModified: null,
      },
    });
    expect(preservedFutureAbsolute.mode).toBe("cacheable");
    expect(preservedFutureAbsolute.ttlSeconds).toBe(600);
    expect(preservedFutureAbsolute.reusableMaxAgeSeconds).toBeNull();
    expect(preservedFutureAbsolute.expiresAt).toEqual(
      new Date(nowMs + 900_000),
    );

    const noCacheBeats304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs + 3_600_000).toUTCString() },
      previousPolicy: {
        kind: "revalidate",
        etag: '"nc-1"',
        lastModified: null,
      },
    });
    expect(noCacheBeats304Expires.mode).toBe("revalidate");
    expect(noCacheBeats304Expires.ttlSeconds).toBe(0);

    const maxAgeBeats304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs + 3_600_000).toUTCString() },
      previousPolicy: {
        kind: "max_age",
        maxAgeSeconds: 60,
        etag: '"ma-1"',
        lastModified: null,
      },
    });
    expect(maxAgeBeats304Expires.mode).toBe("cacheable");
    expect(maxAgeBeats304Expires.ttlSeconds).toBe(60);

    const replacedCcAllows304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: {
        "cache-control": "public",
        expires: new Date(nowMs + 600_000).toUTCString(),
      },
      previousPolicy: {
        kind: "revalidate",
        etag: '"nc-1"',
        lastModified: null,
      },
    });
    expect(replacedCcAllows304Expires.mode).toBe("cacheable");
    expect(replacedCcAllows304Expires.ttlSeconds).toBe(600);
    expect(replacedCcAllows304Expires.reusableMaxAgeSeconds).toBeNull();

    const storedExpiresUpdatedBy304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs + 600_000).toUTCString() },
      previousPolicy: {
        kind: "expires",
        expiresAt: new Date(nowMs - 60_000),
        etag: '"exp-1"',
        lastModified: null,
      },
    });
    expect(storedExpiresUpdatedBy304Expires.mode).toBe("cacheable");
    expect(storedExpiresUpdatedBy304Expires.freshnessSource).toBe("expires");
    expect(storedExpiresUpdatedBy304Expires.ttlSeconds).toBe(600);
    expect(storedExpiresUpdatedBy304Expires.reusableMaxAgeSeconds).toBeNull();

    const defaultYieldsToExpired304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs - 60_000).toUTCString() },
      previousPolicy: {
        kind: "default",
        etag: '"def-1"',
        lastModified: null,
      },
    });
    expect(defaultYieldsToExpired304Expires.mode).toBe("revalidate");
    expect(defaultYieldsToExpired304Expires.freshnessSource).toBe("expires");
    expect(defaultYieldsToExpired304Expires.ttlSeconds).toBe(0);
    expect(defaultYieldsToExpired304Expires.reusableMaxAgeSeconds).toBeNull();

    const defaultYieldsToFuture304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs + 60_000).toUTCString() },
      previousPolicy: {
        kind: "default",
        etag: '"def-1"',
        lastModified: null,
      },
    });
    expect(defaultYieldsToFuture304Expires.mode).toBe("cacheable");
    expect(defaultYieldsToFuture304Expires.freshnessSource).toBe("expires");
    expect(defaultYieldsToFuture304Expires.ttlSeconds).toBe(60);
    expect(defaultYieldsToFuture304Expires.reusableMaxAgeSeconds).toBeNull();

    const defaultRenewsOnHeaderless304 = computeCimdCacheExpiry({
      nowMs,
      headers: {},
      previousPolicy: {
        kind: "default",
        etag: '"def-1"',
        lastModified: null,
      },
    });
    expect(defaultRenewsOnHeaderless304.mode).toBe("cacheable");
    expect(defaultRenewsOnHeaderless304.freshnessSource).toBe("default");
    expect(defaultRenewsOnHeaderless304.ttlSeconds).toBe(
      CIMD_DEFAULT_CACHE_TTL_SECONDS,
    );
    expect(defaultRenewsOnHeaderless304.reusableMaxAgeSeconds).toBeNull();

    const explicitMaxAgeBeatsExpired304Expires = computeCimdCacheExpiry({
      nowMs,
      headers: { expires: new Date(nowMs - 60_000).toUTCString() },
      previousPolicy: {
        kind: "max_age",
        maxAgeSeconds: 300,
        etag: '"ma-300"',
        lastModified: null,
      },
    });
    expect(explicitMaxAgeBeatsExpired304Expires.mode).toBe("cacheable");
    expect(explicitMaxAgeBeatsExpired304Expires.freshnessSource).toBe(
      "max_age",
    );
    expect(explicitMaxAgeBeatsExpired304Expires.ttlSeconds).toBe(300);
    expect(explicitMaxAgeBeatsExpired304Expires.reusableMaxAgeSeconds).toBe(
      300,
    );

    const t1230 = Date.UTC(2026, 11, 20, 12, 30, 0);
    const t1200 = Date.UTC(2026, 11, 20, 12, 0, 0);
    const t1300 = Date.UTC(2026, 11, 20, 13, 0, 0);

    const expiresWithDateAndAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: new Date(t1200).toUTCString(),
        expires: new Date(t1300).toUTCString(),
        age: "1800",
      },
    });
    expect(expiresWithDateAndAge.mode).toBe("cacheable");
    expect(expiresWithDateAndAge.freshnessSource).toBe("expires");
    expect(expiresWithDateAndAge.ttlSeconds).toBe(1800);

    const expiresWithHigherProxyAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: new Date(t1200).toUTCString(),
        expires: new Date(t1300).toUTCString(),
        age: "2400",
      },
    });
    expect(expiresWithHigherProxyAge.mode).toBe("cacheable");
    expect(expiresWithHigherProxyAge.ttlSeconds).toBe(1200);

    const expiresWithoutDateAndFullAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: new Date(t1300).toUTCString(),
        age: "1800",
      },
    });
    expect(expiresWithoutDateAndFullAge.mode).toBe("revalidate");
    expect(expiresWithoutDateAndFullAge.freshnessSource).toBe("expires");
    expect(expiresWithoutDateAndFullAge.ttlSeconds).toBe(0);

    const expiresWithoutDateAndPartialAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: new Date(t1300).toUTCString(),
        age: "600",
      },
    });
    expect(expiresWithoutDateAndPartialAge.mode).toBe("cacheable");
    expect(expiresWithoutDateAndPartialAge.ttlSeconds).toBe(1200);

    const expiresWithInvalidDateAndAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: "2026-12-20T12:00:00Z",
        expires: new Date(t1300).toUTCString(),
        age: "1800",
      },
    });
    expect(expiresWithInvalidDateAndAge.mode).toBe("revalidate");
    expect(expiresWithInvalidDateAndAge.ttlSeconds).toBe(0);

    const expiresWithIsoFormatRejected = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "2099-01-01T00:00:00Z",
      },
    });
    expect(expiresWithIsoFormatRejected.mode).toBe("revalidate");
    expect(expiresWithIsoFormatRejected.freshnessSource).toBe("expires");
    expect(expiresWithIsoFormatRejected.ttlSeconds).toBe(0);

    const expiresWithFractionalApparentAge = computeCimdCacheExpiry({
      nowMs: t1200 + 500,
      headers: {
        date: new Date(t1200).toUTCString(),
        expires: new Date(t1200 + 10_000).toUTCString(),
      },
    });
    expect(expiresWithFractionalApparentAge.mode).toBe("cacheable");
    expect(expiresWithFractionalApparentAge.ttlSeconds).toBe(9);

    const expiresRfc850AndAsctime = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: "Sunday, 20-Dec-26 12:00:00 GMT",
        expires: "Sun Dec 20 13:00:00 2026",
        age: "1800",
      },
    });
    expect(expiresRfc850AndAsctime.mode).toBe("cacheable");
    expect(expiresRfc850AndAsctime.ttlSeconds).toBe(1800);

    const expiresWithResponseDelay = computeCimdCacheExpiry({
      requestTimeMs: t1200,
      nowMs: t1200 + 2000,
      headers: {
        date: new Date(t1200).toUTCString(),
        expires: new Date(t1200 + 10_000).toUTCString(),
        age: "9",
      },
    });
    expect(expiresWithResponseDelay.mode).toBe("revalidate");
    expect(expiresWithResponseDelay.ttlSeconds).toBe(0);

    const maxAgeWithResponseDelay = computeCimdCacheExpiry({
      requestTimeMs: t1200,
      nowMs: t1200 + 2000,
      headers: {
        "cache-control": "max-age=10",
        age: "9",
      },
    });
    expect(maxAgeWithResponseDelay.mode).toBe("revalidate");
    expect(maxAgeWithResponseDelay.ttlSeconds).toBe(0);

    const invalidCalendarExpires = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Wed, 31 Feb 2027 13:00:00 GMT",
      },
    });
    expect(invalidCalendarExpires.mode).toBe("revalidate");
    expect(invalidCalendarExpires.ttlSeconds).toBe(0);

    const validCalendarExpiresControl = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Wed, 03 Mar 2027 13:00:00 GMT",
      },
    });
    expect(validCalendarExpiresControl.mode).toBe("cacheable");
    expect(validCalendarExpiresControl.ttlSeconds).toBe(
      CIMD_MAX_CACHE_TTL_SECONDS,
    );

    const rfc850PastCenturyRollover = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Sunday, 06-Nov-94 08:49:37 GMT",
      },
    });
    expect(rfc850PastCenturyRollover.mode).toBe("revalidate");
    expect(rfc850PastCenturyRollover.ttlSeconds).toBe(0);

    const rfc850BoundaryOneSecondOver50Years = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Monday, 20-Dec-76 12:30:01 GMT",
      },
    });
    expect(rfc850BoundaryOneSecondOver50Years.mode).toBe("revalidate");
    expect(rfc850BoundaryOneSecondOver50Years.ttlSeconds).toBe(0);

    const rfc850BoundaryExact50Years = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Sunday, 20-Dec-76 12:30:00 GMT",
      },
    });
    expect(rfc850BoundaryExact50Years.mode).toBe("cacheable");
    expect(rfc850BoundaryExact50Years.ttlSeconds).toBe(
      CIMD_MAX_CACHE_TTL_SECONDS,
    );

    const mismatchedWeekdayImf = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Mon, 20 Dec 2026 13:00:00 GMT",
      },
    });
    expect(mismatchedWeekdayImf.mode).toBe("revalidate");
    expect(mismatchedWeekdayImf.ttlSeconds).toBe(0);

    const matchingWeekdayImfControl = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Sun, 20 Dec 2026 13:00:00 GMT",
      },
    });
    expect(matchingWeekdayImfControl.mode).toBe("cacheable");
    expect(matchingWeekdayImfControl.ttlSeconds).toBe(1800);

    const mismatchedWeekdayRfc850 = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Monday, 20-Dec-26 13:00:00 GMT",
      },
    });
    expect(mismatchedWeekdayRfc850.mode).toBe("revalidate");
    expect(mismatchedWeekdayRfc850.ttlSeconds).toBe(0);

    const mismatchedWeekdayAsctime = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Mon Dec 20 13:00:00 2026",
      },
    });
    expect(mismatchedWeekdayAsctime.mode).toBe("revalidate");
    expect(mismatchedWeekdayAsctime.ttlSeconds).toBe(0);

    const leapSecondStaleDate = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: "Sat, 31 Dec 2016 23:59:60 GMT",
        "cache-control": "max-age=300",
      },
    });
    expect(leapSecondStaleDate.mode).toBe("revalidate");
    expect(leapSecondStaleDate.ttlSeconds).toBe(0);

    const leapSecondFutureExpires = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Thu, 31 Dec 2026 23:59:60 GMT",
      },
    });
    expect(leapSecondFutureExpires.mode).toBe("cacheable");
    expect(leapSecondFutureExpires.ttlSeconds).toBe(CIMD_MAX_CACHE_TTL_SECONDS);

    const invalidNonLeapSecond = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        expires: "Sun, 20 Dec 2026 13:00:60 GMT",
      },
    });
    expect(invalidNonLeapSecond.mode).toBe("revalidate");
    expect(invalidNonLeapSecond.ttlSeconds).toBe(0);

    const storedExpires304WithAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: { age: "1800" },
      previousPolicy: {
        kind: "expires",
        expiresAt: new Date(t1300),
        etag: '"exp-age"',
        lastModified: null,
      },
    });
    expect(storedExpires304WithAge.mode).toBe("cacheable");
    expect(storedExpires304WithAge.ttlSeconds).toBe(1800);

    const default304WithExpiresDateAge = computeCimdCacheExpiry({
      nowMs: t1230,
      headers: {
        date: new Date(t1200).toUTCString(),
        expires: new Date(t1300).toUTCString(),
        age: "1800",
      },
      previousPolicy: {
        kind: "default",
        etag: '"def-age"',
        lastModified: null,
      },
    });
    expect(default304WithExpiresDateAge.mode).toBe("cacheable");
    expect(default304WithExpiresDateAge.freshnessSource).toBe("expires");
    expect(default304WithExpiresDateAge.ttlSeconds).toBe(1800);

    expect(decideCimdLookupAction(undefined, nowMs)).toEqual({
      kind: "fetch",
      allowNotModified: false,
      ifNoneMatch: null,
      ifModifiedSince: null,
    });
    expect(
      decideCimdLookupAction(
        {
          revokedAt: new Date(nowMs - 1000),
          metadataCacheMode: "cacheable",
          metadataEtag: '"v1"',
          metadataLastModified: null,
          metadataExpiresAt: new Date(nowMs + 60_000),
        },
        nowMs,
      ),
    ).toEqual({ kind: "revoked" });
    expect(
      decideCimdLookupAction(
        {
          revokedAt: null,
          metadataCacheMode: "cacheable",
          metadataEtag: '"v1"',
          metadataLastModified: null,
          metadataExpiresAt: new Date(nowMs + 60_000),
        },
        nowMs,
      ),
    ).toEqual({ kind: "fresh" });
    expect(
      decideCimdLookupAction(
        {
          revokedAt: null,
          metadataCacheMode: "revalidate",
          metadataEtag: '"v1"',
          metadataLastModified: "Sun, 20 Dec 2026 11:00:00 GMT",
          metadataExpiresAt: new Date(nowMs),
        },
        nowMs,
      ),
    ).toEqual({
      kind: "fetch",
      allowNotModified: true,
      ifNoneMatch: '"v1"',
      ifModifiedSince: "Sun, 20 Dec 2026 11:00:00 GMT",
    });
    expect(
      decideCimdLookupAction(
        {
          revokedAt: null,
          metadataCacheMode: "no_store",
          metadataEtag: '"ignored"',
          metadataLastModified: null,
          metadataExpiresAt: new Date(nowMs + 60_000),
        },
        nowMs,
      ),
    ).toEqual({
      kind: "fetch",
      allowNotModified: false,
      ifNoneMatch: null,
      ifModifiedSince: null,
    });
  });
});
