import { NECH_INLINE_ICON_DATA_URI } from "./mcp-identity-icon";

export { NECH_INLINE_ICON_DATA_URI };

export const NECH_BRAND_NAME = "Nech";
export const NECH_OPERATOR_NAME = "Comonad Limited";
export const NECH_OPERATOR_COUNTRY = "England and Wales";
export const NECH_COMPANY_NUMBER = "15713725";
export const NECH_WEBSITE_URL = "https://nech.ai";
export const NECH_DOCS_URL = "https://nech.ai/docs";
export const NECH_MCP_DOCS_URL = "https://nech.ai/docs/mcp";
export const NECH_SERVER_NAME = "nech-api";
export const NECH_SERVER_TITLE = "Nech";
export const NECH_SERVER_VERSION = "0.1.0";
export const NECH_SERVER_DESCRIPTION =
  "Shared workspace messaging, knowledge, memory, and handoffs for humans and AI agents operated by Comonad Limited.";
export const NECH_RESOURCE_NAME = "Nech MCP";
export const NECH_ICON_PNG_PATH = "/icon-128.png";
export const NECH_ICON_SVG_PATH = "/icon.svg";
export const NECH_FAVICON_PATH = "/favicon.ico";
export const NECH_ICON_PNG_URL = `${NECH_WEBSITE_URL}${NECH_ICON_PNG_PATH}`;
export const NECH_ICON_SVG_URL = `${NECH_WEBSITE_URL}${NECH_ICON_SVG_PATH}`;

export const MAX_CLIENT_METADATA_URI_LENGTH = 2048;
export const MAX_CIMD_CLIENT_ID_LENGTH = 2048;
export const MAX_INLINE_ICON_BYTES = 10_240;
export const MAX_SERVER_INFO_JSON_CHARS = 16_000;

export const CLIENT_METADATA_URI_FIELDS = [
  "logo_uri",
  "client_uri",
  "policy_uri",
  "tos_uri",
] as const;

export type ClientMetadataUriField =
  (typeof CLIENT_METADATA_URI_FIELDS)[number];

export interface NechMcpIcon {
  readonly src: string;
  readonly mimeType: "image/png";
  readonly sizes: string[];
}

export interface NechMcpServerInfo {
  readonly name: string;
  readonly title: string;
  readonly version: string;
  readonly description: string;
  readonly websiteUrl: string;
  readonly icons: NechMcpIcon[];
}

export interface NechPolicyUrls {
  readonly documentationUrl: string;
  readonly privacyPolicyUrl?: string | undefined;
  readonly termsOfServiceUrl?: string | undefined;
  readonly supportUrl?: string | undefined;
}

export const NECH_PUBLIC_METADATA_URLS: NechPolicyUrls = {
  documentationUrl: NECH_MCP_DOCS_URL,
};

export interface OAuthProtectedResourceMetadata {
  readonly resource: string;
  readonly resource_name: string;
  readonly authorization_servers: readonly string[];
  readonly bearer_methods_supported: readonly ["header"];
  readonly scopes_supported: readonly string[];
  readonly resource_documentation?: string | undefined;
  readonly resource_policy_uri?: string | undefined;
  readonly resource_tos_uri?: string | undefined;
}

export interface OAuthAuthorizationServerMetadata {
  readonly issuer: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly registration_endpoint: string;
  readonly revocation_endpoint: string;
  readonly response_types_supported: readonly ["code"];
  readonly grant_types_supported: readonly [
    "authorization_code",
    "refresh_token",
  ];
  readonly code_challenge_methods_supported: readonly ["S256"];
  readonly token_endpoint_auth_methods_supported: readonly ["none"];
  readonly revocation_endpoint_auth_methods_supported: readonly ["none"];
  readonly client_id_metadata_document_supported: true;
  readonly scopes_supported: readonly string[];
  readonly service_documentation?: string | undefined;
  readonly op_policy_uri?: string | undefined;
  readonly op_tos_uri?: string | undefined;
}

export interface NechDirectorySubmissionMetadata {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly operatorName: string;
  readonly operatorCountry: string;
  readonly companyNumber: string;
  readonly websiteUrl: string;
  readonly documentationUrl: string;
  readonly iconPngUrl: string;
  readonly iconSvgUrl: string;
  readonly iconDataUri: string;
  readonly privacyPolicyUrl?: string | undefined;
  readonly termsOfServiceUrl?: string | undefined;
  readonly supportUrl?: string | undefined;
}

export interface OAuthClientMetadataUris {
  readonly logoUri: string | null;
  readonly clientUri: string | null;
  readonly policyUri: string | null;
  readonly tosUri: string | null;
}

export type ClientMetadataUriResult =
  | {
      readonly ok: true;
      readonly uri: string;
      readonly hostname: string;
    }
  | {
      readonly ok: false;
      readonly field: ClientMetadataUriField;
      readonly reason: string;
    };

export type CimdClientIdUriResult =
  | {
      readonly ok: true;
      readonly uri: string;
      readonly hostname: string;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

export type ClientMetadataHostRelation =
  | { readonly kind: "same_host"; readonly metadataHost: string }
  | {
      readonly kind: "different_host";
      readonly metadataHost: string;
      readonly redirectHost: string;
    }
  | { readonly kind: "native_redirect"; readonly metadataHost: string };

export interface McpIdentityState {
  readonly serverInfoJsonChars: number;
  readonly inlineIconBytes: number;
  readonly inlineIconIsPng: boolean;
  readonly hasPolicyUrl: boolean;
  readonly hasTermsUrl: boolean;
}

const MAX_HOSTNAME_LENGTH = 253;
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS_PATTERN = /^\d+$/;
const STRICT_PORT_PATTERN = /^[1-9]\d{0,4}$/;
const UNSAFE_URI_CHARS_PATTERN = /["<>`{}|^\\*]/;
const NUMERIC_OR_HEX_IPV4_PATTERN =
  /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}$/;
const FORBIDDEN_CIMD_ENCODED_PATTERN = /%(?:00|2e|2f|5c)/i;
const INVALID_PERCENT_ESCAPE_PATTERN = /%(?![0-9a-fA-F]{2})/;

const RESERVED_PUBLIC_HOST_SUFFIXES: readonly string[] = [
  "localhost",
  "local",
  "internal",
  "home.arpa",
  "localdomain",
  "lan",
  "test",
  "example",
  "invalid",
  "onion",
  "alt",
  "arpa",
];

function hasNonPrintableAscii(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code >= 0x7f) {
      return true;
    }
  }
  return false;
}

function isReservedPublicHost(hostname: string): boolean {
  for (const suffix of RESERVED_PUBLIC_HOST_SUFFIXES) {
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

function extractRawHttpsHost(raw: string): string | null {
  const afterScheme = raw.slice(8);
  if (afterScheme.length === 0 || afterScheme.startsWith("/")) return null;
  let end = afterScheme.length;
  for (let i = 0; i < afterScheme.length; i += 1) {
    const ch = afterScheme[i];
    if (ch === "/" || ch === "?" || ch === "#") {
      end = i;
      break;
    }
  }
  const authority = afterScheme.slice(0, end);
  if (
    authority.length === 0 ||
    authority.includes("@") ||
    authority.includes("*") ||
    authority.includes("[") ||
    authority.includes("]")
  ) {
    return null;
  }
  const colonIdx = authority.indexOf(":");
  if (colonIdx !== -1) {
    if (authority.indexOf(":", colonIdx + 1) !== -1) return null;
    const portStr = authority.slice(colonIdx + 1);
    if (!STRICT_PORT_PATTERN.test(portStr)) return null;
    const portNum = Number(portStr);
    if (portNum < 1 || portNum > 65535) return null;
    return authority.slice(0, colonIdx).toLowerCase();
  }
  return authority.toLowerCase();
}

export function validateClientMetadataUri(
  raw: string,
  field: ClientMetadataUriField = "client_uri",
): ClientMetadataUriResult {
  const reject = (reason: string): ClientMetadataUriResult => ({
    ok: false,
    field,
    reason,
  });

  if (raw.length === 0 || raw.length > MAX_CLIENT_METADATA_URI_LENGTH) {
    return reject(`${field} length out of range`);
  }
  if (hasNonPrintableAscii(raw)) {
    return reject(`${field} must contain printable ASCII characters only`);
  }
  if (UNSAFE_URI_CHARS_PATTERN.test(raw)) {
    return reject(`${field} contains disallowed URI characters`);
  }
  if (field === "logo_uri" && raw.includes("#")) {
    return reject("logo_uri must not contain fragments");
  }
  if (!raw.startsWith("https://")) {
    return reject(`${field} must use lowercase https://`);
  }

  const host = extractRawHttpsHost(raw);
  if (host === null || host.length === 0) {
    return reject(`${field} authority is invalid`);
  }
  if (
    host.length > MAX_HOSTNAME_LENGTH ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    host.includes("..") ||
    NUMERIC_OR_HEX_IPV4_PATTERN.test(host)
  ) {
    return reject(`${field} hostname is invalid`);
  }

  const labels = host.split(".");
  if (labels.length < 2) {
    return reject(`${field} must use a multi-label public hostname`);
  }
  for (const label of labels) {
    if (!DNS_LABEL_PATTERN.test(label)) {
      return reject(`${field} hostname label is invalid`);
    }
  }
  const tld = labels[labels.length - 1];
  if (tld === undefined || ALL_DIGITS_PATTERN.test(tld)) {
    return reject(`${field} must not use a numeric TLD`);
  }
  if (isReservedPublicHost(host)) {
    return reject(`${field} must not use a reserved or private suffix`);
  }

  return { ok: true, uri: raw, hostname: host };
}

export function validateCimdClientIdUri(raw: string): CimdClientIdUriResult {
  const reject = (reason: string): CimdClientIdUriResult => ({
    ok: false,
    reason,
  });

  if (raw.length < 12 || raw.length > MAX_CIMD_CLIENT_ID_LENGTH) {
    return reject("client_id URL length out of range");
  }
  if (hasNonPrintableAscii(raw)) {
    return reject("client_id URL must contain printable ASCII characters only");
  }
  if (UNSAFE_URI_CHARS_PATTERN.test(raw)) {
    return reject("client_id URL contains disallowed URI characters");
  }
  if (raw.includes("?") || raw.includes("#")) {
    return reject("client_id URL must not contain query or fragment");
  }
  if (!raw.startsWith("https://")) {
    return reject("client_id URL must use lowercase https://");
  }

  const afterScheme = raw.slice(8);
  const slashIdx = afterScheme.indexOf("/");
  if (slashIdx <= 0) {
    return reject("client_id URL must contain a host and non-root path");
  }

  const authority = afterScheme.slice(0, slashIdx);
  if (
    authority.length === 0 ||
    authority.includes("@") ||
    authority.includes(":") ||
    authority.includes("[") ||
    authority.includes("]")
  ) {
    return reject(
      "client_id URL must use a bare public hostname on default port 443 without userinfo",
    );
  }
  if (authority !== authority.toLowerCase()) {
    return reject("client_id URL hostname must already be lowercase ASCII");
  }
  if (
    authority.length > MAX_HOSTNAME_LENGTH ||
    authority.startsWith(".") ||
    authority.endsWith(".") ||
    authority.includes("..") ||
    NUMERIC_OR_HEX_IPV4_PATTERN.test(authority)
  ) {
    return reject("client_id URL hostname is invalid");
  }

  const labels = authority.split(".");
  if (labels.length < 2) {
    return reject("client_id URL must use a multi-label public hostname");
  }
  for (const label of labels) {
    if (!DNS_LABEL_PATTERN.test(label)) {
      return reject("client_id URL hostname label is invalid");
    }
  }
  const tld = labels[labels.length - 1];
  if (tld === undefined || ALL_DIGITS_PATTERN.test(tld)) {
    return reject("client_id URL must not use a numeric TLD");
  }
  if (isReservedPublicHost(authority)) {
    return reject("client_id URL must not use a reserved or private suffix");
  }

  const path = afterScheme.slice(slashIdx);
  if (path.length < 2 || path.includes("//")) {
    return reject("client_id URL must contain a normalized non-root path");
  }
  if (
    INVALID_PERCENT_ESCAPE_PATTERN.test(path) ||
    FORBIDDEN_CIMD_ENCODED_PATTERN.test(path)
  ) {
    return reject(
      "client_id URL path contains invalid or forbidden percent-encoding",
    );
  }
  const segments = path.slice(1).split("/");
  let hasNonEmptySegment = false;
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return reject("client_id URL path must not contain dot segments");
    }
    if (segment.length > 0) {
      hasNonEmptySegment = true;
    }
  }
  if (!hasNonEmptySegment) {
    return reject("client_id URL path must contain a non-empty segment");
  }

  return { ok: true, uri: raw, hostname: authority };
}

export function classifyClientMetadataHostRelation(
  metadataHost: string,
  redirectUri: string,
): ClientMetadataHostRelation {
  const normalizedMeta = metadataHost.toLowerCase();
  if (!redirectUri.startsWith("https://")) {
    return { kind: "native_redirect", metadataHost: normalizedMeta };
  }
  const redirectHost = extractRawHttpsHost(redirectUri);
  if (redirectHost === null || redirectHost.length === 0) {
    return { kind: "native_redirect", metadataHost: normalizedMeta };
  }
  if (redirectHost === normalizedMeta) {
    return { kind: "same_host", metadataHost: normalizedMeta };
  }
  return {
    kind: "different_host",
    metadataHost: normalizedMeta,
    redirectHost,
  };
}

function readOptionalValidatedUrl(
  raw: string | undefined,
  field: ClientMetadataUriField,
): string | undefined {
  if (raw === undefined) return undefined;
  const checked = validateClientMetadataUri(raw, field);
  return checked.ok ? checked.uri : undefined;
}

export function buildMcpServerInfo(): NechMcpServerInfo {
  return {
    name: NECH_SERVER_NAME,
    title: NECH_SERVER_TITLE,
    version: NECH_SERVER_VERSION,
    description: NECH_SERVER_DESCRIPTION,
    websiteUrl: NECH_WEBSITE_URL,
    icons: [
      {
        src: NECH_INLINE_ICON_DATA_URI,
        mimeType: "image/png",
        sizes: ["128x128"],
      },
      {
        src: NECH_ICON_PNG_URL,
        mimeType: "image/png",
        sizes: ["128x128"],
      },
    ],
  };
}

export function buildOAuthProtectedResourceMetadata(input: {
  readonly resource: string;
  readonly authorizationServers: readonly string[];
  readonly scopesSupported: readonly string[];
  readonly urls?: NechPolicyUrls | undefined;
}): OAuthProtectedResourceMetadata {
  const urls = input.urls ?? NECH_PUBLIC_METADATA_URLS;
  const docsUri = readOptionalValidatedUrl(urls.documentationUrl, "client_uri");
  const policyUri = readOptionalValidatedUrl(
    urls.privacyPolicyUrl,
    "policy_uri",
  );
  const tosUri = readOptionalValidatedUrl(urls.termsOfServiceUrl, "tos_uri");
  return {
    resource: input.resource,
    resource_name: NECH_RESOURCE_NAME,
    authorization_servers: [...input.authorizationServers],
    bearer_methods_supported: ["header"],
    scopes_supported: [...input.scopesSupported],
    ...(docsUri !== undefined ? { resource_documentation: docsUri } : {}),
    ...(policyUri !== undefined ? { resource_policy_uri: policyUri } : {}),
    ...(tosUri !== undefined ? { resource_tos_uri: tosUri } : {}),
  };
}

export function buildOAuthAuthorizationServerMetadata(input: {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  readonly revocationEndpoint: string;
  readonly scopesSupported: readonly string[];
  readonly urls?: NechPolicyUrls | undefined;
}): OAuthAuthorizationServerMetadata {
  const urls = input.urls ?? NECH_PUBLIC_METADATA_URLS;
  const docsUri = readOptionalValidatedUrl(urls.documentationUrl, "client_uri");
  const policyUri = readOptionalValidatedUrl(
    urls.privacyPolicyUrl,
    "policy_uri",
  );
  const tosUri = readOptionalValidatedUrl(urls.termsOfServiceUrl, "tos_uri");
  return {
    issuer: input.issuer,
    authorization_endpoint: input.authorizationEndpoint,
    token_endpoint: input.tokenEndpoint,
    registration_endpoint: input.registrationEndpoint,
    revocation_endpoint: input.revocationEndpoint,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    scopes_supported: [...input.scopesSupported],
    ...(docsUri !== undefined ? { service_documentation: docsUri } : {}),
    ...(policyUri !== undefined ? { op_policy_uri: policyUri } : {}),
    ...(tosUri !== undefined ? { op_tos_uri: tosUri } : {}),
  };
}

export function buildDirectorySubmissionMetadata(
  urls: NechPolicyUrls = NECH_PUBLIC_METADATA_URLS,
): NechDirectorySubmissionMetadata {
  const docsUri =
    readOptionalValidatedUrl(urls.documentationUrl, "client_uri") ??
    NECH_MCP_DOCS_URL;
  const policyUri = readOptionalValidatedUrl(
    urls.privacyPolicyUrl,
    "policy_uri",
  );
  const tosUri = readOptionalValidatedUrl(urls.termsOfServiceUrl, "tos_uri");
  const supportUri = readOptionalValidatedUrl(urls.supportUrl, "client_uri");
  return {
    name: NECH_SERVER_NAME,
    title: NECH_SERVER_TITLE,
    description: NECH_SERVER_DESCRIPTION,
    operatorName: NECH_OPERATOR_NAME,
    operatorCountry: NECH_OPERATOR_COUNTRY,
    companyNumber: NECH_COMPANY_NUMBER,
    websiteUrl: NECH_WEBSITE_URL,
    documentationUrl: docsUri,
    iconPngUrl: NECH_ICON_PNG_URL,
    iconSvgUrl: NECH_ICON_SVG_URL,
    iconDataUri: NECH_INLINE_ICON_DATA_URI,
    ...(policyUri !== undefined ? { privacyPolicyUrl: policyUri } : {}),
    ...(tosUri !== undefined ? { termsOfServiceUrl: tosUri } : {}),
    ...(supportUri !== undefined ? { supportUrl: supportUri } : {}),
  };
}
