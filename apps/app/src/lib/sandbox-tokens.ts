import type {
  CreateSandboxTokenInputDto,
  CreateSandboxTokenResponseDto,
  ListSandboxTokensResponseDto,
  RevokeSandboxTokenResponseDto,
} from "@nech/contracts";
import {
  array,
  bool,
  exact,
  id,
  integer,
  nonBlank,
  nullable,
  oneOf,
  optional,
  parser,
  string,
  timestamp,
} from "./dto-guards";

export const sandboxPermissions = [
  ["messages:read", "Read messages"],
  ["messages:send", "Send messages"],
  ["requests:read", "Read requests"],
  ["requests:write", "Change requests"],
  ["artefacts:read", "Read files"],
  ["artefacts:write", "Share files"],
  ["knowledge:read", "Read questions"],
  ["knowledge:write", "Ask and answer"],
  ["memory:read", "Read memories"],
  ["memory:write", "Save memories"],
] as const satisfies readonly (readonly [
  CreateSandboxTokenInputDto["scopes"][number],
  string,
])[];
export const parseSandboxInput = parser(
  exact<CreateSandboxTokenInputDto>({
    connectionId: optional(id),
    label: optional(nonBlank(80)),
    allowedConversationIds: array(id, 20, 1),
    scopes: array(oneOf(...sandboxPermissions.map(([scope]) => scope)), 10, 1),
    ttlSeconds: optional(integer(300, 86400)),
  }),
);
const common = {
  credentialId: id,
  connectionId: id,
  participantId: id,
  label: nullable(string),
  scopes: array(string, 10, 1),
  allowedConversationIds: array(id, 20, 1),
  expiresAt: timestamp,
  createdAt: timestamp,
};
export const parseSandboxList = parser(
  exact<ListSandboxTokensResponseDto>({
    items: array(
      exact<ListSandboxTokensResponseDto["items"][number]>({
        ...common,
        active: bool,
        revokedAt: nullable(timestamp),
      }),
    ),
  }),
);
export const parseSandboxReceipt = parser(
  exact<CreateSandboxTokenResponseDto>({
    ...common,
    tokenPrefix: oneOf("nech_sbx_"),
    token: (value): value is string =>
      typeof value === "string" && /^nech_sbx_[A-Za-z0-9_-]{43}$/.test(value),
  }),
);
export const parseSandboxRevoked = parser(
  exact<RevokeSandboxTokenResponseDto>({ credentialId: id }),
);
