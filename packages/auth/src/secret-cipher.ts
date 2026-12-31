import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type {
  AdapterId,
  ConnectionId,
  ConnectionSecretId,
  WorkspaceId,
} from "./principal";
import type { Result } from "./result";

export type SecretPurpose = "inbound_verify" | "outbound_sign";

export const SECRET_KEY_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const SECRET_KEY_BYTES = 32;
export const SECRET_IV_BYTES = 12;
export const SECRET_AUTH_TAG_BYTES = 16;
export const MIN_SECRET_KEY_RING_SIZE = 1;
export const MAX_SECRET_KEY_RING_SIZE = 8;
export const MIN_SIGNING_SECRET_BYTES = 16;
export const MAX_SIGNING_SECRET_BYTES = 512;
export const MIN_OUTBOUND_WHSEC_BYTES = 24;
export const MAX_OUTBOUND_WHSEC_BYTES = 64;
export const WEBHOOK_SECRET_PREFIX = "whsec_";

const STRICT_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export interface SecretKeyRing {
  readonly activeKeyId: string;
  readonly keys: ReadonlyMap<string, Buffer>;
}

export interface SecretEnvelope {
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

export interface SecretAadContext {
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly purpose: SecretPurpose;
  readonly secretId: ConnectionSecretId;
  readonly keyId: string;
}

export type SecretKeyRingError = {
  readonly _tag: "InvalidSecretKeyRing";
  readonly reason: string;
};

export type SecretSealError = {
  readonly _tag: "SecretSealFailed";
  readonly reason: string;
};

export type SecretOpenError = {
  readonly _tag: "SecretOpenFailed";
  readonly keyId: string;
  readonly reason: string;
};

export type SecretCipherError = SecretSealError | SecretOpenError;

export type AdapterSecretPurpose =
  | "resend_api_key"
  | "resend_webhook_secret"
  | "telegram_bot_token"
  | "telegram_secret_token"
  | "reply_token_key";
export interface AdapterSecretAadContext {
  readonly workspaceId: WorkspaceId;
  readonly adapterId: AdapterId;
  readonly purpose: AdapterSecretPurpose | "api_token" | "webhook_secret";
  readonly secretId: string;
  readonly keyId: string;
}
function adapterAad(context: AdapterSecretAadContext): Buffer {
  return Buffer.from(
    `nech/adapter-secret/v1|${context.workspaceId}|${context.adapterId}|${context.purpose}|${context.secretId}|${context.keyId}`,
  );
}
export type McpEventSecretSlot = "current" | "previous";

export interface McpEventSecretAadContext {
  readonly workspaceId: WorkspaceId;
  readonly subscriptionId: string;
  readonly slot: McpEventSecretSlot;
  readonly keyId: string;
}

export function mcpEventSecretAad(context: McpEventSecretAadContext): Buffer {
  return Buffer.from(
    `nech/mcp-event-secret/v1|${context.workspaceId}|${context.subscriptionId}|${context.slot}|${context.keyId}`,
  );
}

function waitlistClaimAad(keyId: string): Buffer {
  return Buffer.from(`nech/waitlist-claim/v1|${keyId}`);
}

export interface SecretCipher {
  readonly activeKeyId: string;
  sealWaitlistClaim(
    plaintext: Buffer | Uint8Array,
  ): Result<SecretEnvelope, SecretSealError>;
  openWaitlistClaim(envelope: SecretEnvelope): Result<Buffer, SecretOpenError>;
  sealMcpEventSecret(
    plaintext: Buffer | Uint8Array,
    context: Omit<McpEventSecretAadContext, "keyId"> & {
      readonly keyId?: string;
    },
  ): Result<SecretEnvelope, SecretSealError>;
  openMcpEventSecret(
    envelope: SecretEnvelope,
    context: Omit<McpEventSecretAadContext, "keyId">,
  ): Result<Buffer, SecretOpenError>;
  sealAdapter(
    plaintext: Buffer | Uint8Array,
    context: Omit<AdapterSecretAadContext, "keyId"> & {
      readonly keyId?: string;
    },
  ): Result<SecretEnvelope, SecretSealError>;
  resealAdapter(
    envelope: SecretEnvelope,
    context: Omit<AdapterSecretAadContext, "keyId">,
  ): Result<SecretEnvelope, SecretOpenError | SecretSealError>;
  openAdapter(
    envelope: SecretEnvelope,
    context: Omit<AdapterSecretAadContext, "keyId">,
  ): Result<Buffer, SecretOpenError>;
  seal(
    plaintext: Buffer | Uint8Array,
    context: Omit<SecretAadContext, "keyId"> & { readonly keyId?: string },
  ): Result<SecretEnvelope, SecretSealError>;
  open(
    envelope: SecretEnvelope,
    context: Omit<SecretAadContext, "keyId">,
  ): Result<Buffer, SecretOpenError>;
}

export interface GeneratedSigningSecret {
  readonly rawSecret: string;
  readonly keyBytes: Buffer;
}

function decodeBase64Strict(encoded: string): Buffer | undefined {
  if (encoded.length === 0 || !STRICT_BASE64_PATTERN.test(encoded)) {
    return undefined;
  }
  const decoded = Buffer.from(encoded, "base64");
  if (decoded.toString("base64") !== encoded) {
    return undefined;
  }
  return decoded;
}

export function secretAad(context: SecretAadContext): Buffer {
  return Buffer.from(
    `nech/secret/v1|${context.workspaceId}|${context.connectionId}|${context.purpose}|${context.secretId}|${context.keyId}`,
    "utf8",
  );
}

export function parseSecretKeyRing(
  env: Readonly<Record<string, string | undefined>>,
): Result<SecretKeyRing, SecretKeyRingError> {
  const rawKeys = env.NECH_SECRET_KEYS;
  const rawActiveKeyId = env.NECH_SECRET_ACTIVE_KEY_ID;
  if (rawKeys === undefined || rawKeys === "") {
    return {
      ok: false,
      error: {
        _tag: "InvalidSecretKeyRing",
        reason: "NECH_SECRET_KEYS is required",
      },
    };
  }
  if (rawActiveKeyId === undefined || rawActiveKeyId === "") {
    return {
      ok: false,
      error: {
        _tag: "InvalidSecretKeyRing",
        reason: "NECH_SECRET_ACTIVE_KEY_ID is required",
      },
    };
  }
  if (!SECRET_KEY_ID_PATTERN.test(rawActiveKeyId)) {
    return {
      ok: false,
      error: {
        _tag: "InvalidSecretKeyRing",
        reason: "NECH_SECRET_ACTIVE_KEY_ID has invalid format",
      },
    };
  }

  const entries = rawKeys.split(",");
  if (
    entries.length < MIN_SECRET_KEY_RING_SIZE ||
    entries.length > MAX_SECRET_KEY_RING_SIZE
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidSecretKeyRing",
        reason: `NECH_SECRET_KEYS must contain between ${MIN_SECRET_KEY_RING_SIZE} and ${MAX_SECRET_KEY_RING_SIZE} keys`,
      },
    };
  }

  const keys = new Map<string, Buffer>();
  for (const entry of entries) {
    const colonIdx = entry.indexOf(":");
    if (colonIdx <= 0 || entry.indexOf(":", colonIdx + 1) !== -1) {
      return {
        ok: false,
        error: {
          _tag: "InvalidSecretKeyRing",
          reason:
            "each NECH_SECRET_KEYS entry must have <keyId>:<base64> format",
        },
      };
    }
    const keyId = entry.slice(0, colonIdx);
    const encodedKey = entry.slice(colonIdx + 1);
    if (!SECRET_KEY_ID_PATTERN.test(keyId)) {
      return {
        ok: false,
        error: {
          _tag: "InvalidSecretKeyRing",
          reason: "NECH_SECRET_KEYS contains an invalid key id",
        },
      };
    }
    if (keys.has(keyId)) {
      return {
        ok: false,
        error: {
          _tag: "InvalidSecretKeyRing",
          reason: `duplicate key id "${keyId}" in NECH_SECRET_KEYS`,
        },
      };
    }
    const decoded = decodeBase64Strict(encodedKey);
    if (decoded === undefined || decoded.length !== SECRET_KEY_BYTES) {
      return {
        ok: false,
        error: {
          _tag: "InvalidSecretKeyRing",
          reason: `key "${keyId}" must be strict standard base64 encoding exactly ${SECRET_KEY_BYTES} bytes`,
        },
      };
    }
    keys.set(keyId, Buffer.from(decoded));
  }

  if (!keys.has(rawActiveKeyId)) {
    return {
      ok: false,
      error: {
        _tag: "InvalidSecretKeyRing",
        reason: `NECH_SECRET_ACTIVE_KEY_ID "${rawActiveKeyId}" is not present in NECH_SECRET_KEYS`,
      },
    };
  }

  return {
    ok: true,
    value: Object.freeze({
      activeKeyId: rawActiveKeyId,
      keys,
    }),
  };
}

export function createSecretCipher(ring: SecretKeyRing): SecretCipher {
  function seal(
    plaintext: Uint8Array,
    targetKeyId: string,
    aad: Buffer,
  ): Result<SecretEnvelope, SecretSealError> {
    const key = ring.keys.get(targetKeyId);
    if (key === undefined) {
      return {
        ok: false,
        error: {
          _tag: "SecretSealFailed",
          reason: `unknown encryption key id "${targetKeyId}"`,
        },
      };
    }
    const bytes = Buffer.from(plaintext);
    if (
      bytes.length < MIN_SIGNING_SECRET_BYTES ||
      bytes.length > MAX_SIGNING_SECRET_BYTES
    ) {
      return {
        ok: false,
        error: {
          _tag: "SecretSealFailed",
          reason: `secret plaintext must be between ${MIN_SIGNING_SECRET_BYTES} and ${MAX_SIGNING_SECRET_BYTES} bytes`,
        },
      };
    }
    const iv = randomBytes(SECRET_IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv, {
      authTagLength: SECRET_AUTH_TAG_BYTES,
    });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
    const authTag = cipher.getAuthTag();
    if (authTag.length !== SECRET_AUTH_TAG_BYTES) {
      return {
        ok: false,
        error: {
          _tag: "SecretSealFailed",
          reason: "unexpected AES-GCM auth tag length",
        },
      };
    }
    return {
      ok: true,
      value: {
        keyId: targetKeyId,
        iv,
        ciphertext,
        authTag,
      },
    };
  }
  function open(
    envelope: SecretEnvelope,
    aad: Buffer,
  ): Result<Buffer, SecretOpenError> {
    if (!SECRET_KEY_ID_PATTERN.test(envelope.keyId)) {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: "invalid",
          reason: "invalid envelope key id",
        },
      };
    }
    if (envelope.iv.length !== SECRET_IV_BYTES) {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: envelope.keyId,
          reason: "invalid envelope IV length",
        },
      };
    }
    if (envelope.authTag.length !== SECRET_AUTH_TAG_BYTES) {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: envelope.keyId,
          reason: "invalid envelope auth tag length",
        },
      };
    }
    if (
      envelope.ciphertext.length < MIN_SIGNING_SECRET_BYTES ||
      envelope.ciphertext.length > MAX_SIGNING_SECRET_BYTES
    ) {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: envelope.keyId,
          reason: "invalid envelope ciphertext length",
        },
      };
    }
    const key = ring.keys.get(envelope.keyId);
    if (key === undefined) {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: envelope.keyId,
          reason: "unknown decryption key id",
        },
      };
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, envelope.iv, {
        authTagLength: SECRET_AUTH_TAG_BYTES,
      });
      decipher.setAAD(aad);
      decipher.setAuthTag(envelope.authTag);
      const plaintext = Buffer.concat([
        decipher.update(envelope.ciphertext),
        decipher.final(),
      ]);
      return { ok: true, value: plaintext };
    } catch {
      return {
        ok: false,
        error: {
          _tag: "SecretOpenFailed",
          keyId: envelope.keyId,
          reason: "envelope authentication failed",
        },
      };
    }
  }
  return {
    activeKeyId: ring.activeKeyId,
    sealWaitlistClaim(plaintext) {
      const keyId = ring.activeKeyId;
      return seal(plaintext, keyId, waitlistClaimAad(keyId));
    },
    openWaitlistClaim(envelope) {
      return open(envelope, waitlistClaimAad(envelope.keyId));
    },
    sealMcpEventSecret(plaintext, context) {
      const keyId = context.keyId ?? ring.activeKeyId;
      return seal(plaintext, keyId, mcpEventSecretAad({ ...context, keyId }));
    },
    openMcpEventSecret(envelope, context) {
      return open(
        envelope,
        mcpEventSecretAad({ ...context, keyId: envelope.keyId }),
      );
    },
    seal(plaintext, context) {
      const keyId = context.keyId ?? ring.activeKeyId;
      return seal(plaintext, keyId, secretAad({ ...context, keyId }));
    },
    open(envelope, context) {
      return open(envelope, secretAad({ ...context, keyId: envelope.keyId }));
    },
    sealAdapter(plaintext, context) {
      const keyId = context.keyId ?? ring.activeKeyId;
      return seal(plaintext, keyId, adapterAad({ ...context, keyId }));
    },
    resealAdapter(envelope, context) {
      const plain = open(
        envelope,
        adapterAad({ ...context, keyId: envelope.keyId }),
      );
      if (plain.ok === false) return plain;
      try {
        return seal(
          plain.value,
          ring.activeKeyId,
          adapterAad({ ...context, keyId: ring.activeKeyId }),
        );
      } finally {
        plain.value.fill(0);
      }
    },
    openAdapter(envelope, context) {
      return open(envelope, adapterAad({ ...context, keyId: envelope.keyId }));
    },
  };
}

export function parseInboundSigningSecret(
  rawSecret: string,
): Result<Buffer, string> {
  if (rawSecret.length === 0) {
    return { ok: false, error: "signing secret cannot be empty" };
  }
  if (rawSecret !== rawSecret.trim()) {
    return {
      ok: false,
      error: "signing secret must not have leading or trailing whitespace",
    };
  }
  if (hasControlChar(rawSecret)) {
    return {
      ok: false,
      error: "signing secret must not contain control characters",
    };
  }
  if (rawSecret.startsWith(WEBHOOK_SECRET_PREFIX)) {
    const decoded = decodeBase64Strict(
      rawSecret.slice(WEBHOOK_SECRET_PREFIX.length),
    );
    if (decoded === undefined) {
      return {
        ok: false,
        error: "whsec_ signing secret has invalid standard base64 payload",
      };
    }
    if (
      decoded.length < MIN_SIGNING_SECRET_BYTES ||
      decoded.length > MAX_SIGNING_SECRET_BYTES
    ) {
      return {
        ok: false,
        error: `decoded signing secret must be between ${MIN_SIGNING_SECRET_BYTES} and ${MAX_SIGNING_SECRET_BYTES} bytes`,
      };
    }
    return { ok: true, value: decoded };
  }
  const rawBytes = Buffer.from(rawSecret, "utf8");
  if (
    rawBytes.length < MIN_SIGNING_SECRET_BYTES ||
    rawBytes.length > MAX_SIGNING_SECRET_BYTES
  ) {
    return {
      ok: false,
      error: `raw signing secret must be between ${MIN_SIGNING_SECRET_BYTES} and ${MAX_SIGNING_SECRET_BYTES} bytes`,
    };
  }
  return { ok: true, value: rawBytes };
}

export function parseOutboundSigningSecret(
  rawSecret: string,
): Result<Buffer, string> {
  if (rawSecret.length === 0) {
    return { ok: false, error: "signing secret cannot be empty" };
  }
  if (rawSecret !== rawSecret.trim()) {
    return {
      ok: false,
      error: "signing secret must not have leading or trailing whitespace",
    };
  }
  if (hasControlChar(rawSecret)) {
    return {
      ok: false,
      error: "signing secret must not contain control characters",
    };
  }
  if (!rawSecret.startsWith(WEBHOOK_SECRET_PREFIX)) {
    return {
      ok: false,
      error: "signing secret must start with whsec_",
    };
  }
  const decoded = decodeBase64Strict(
    rawSecret.slice(WEBHOOK_SECRET_PREFIX.length),
  );
  if (decoded === undefined) {
    return {
      ok: false,
      error: "whsec_ signing secret has invalid standard base64 payload",
    };
  }
  if (
    decoded.length < MIN_OUTBOUND_WHSEC_BYTES ||
    decoded.length > MAX_OUTBOUND_WHSEC_BYTES
  ) {
    return {
      ok: false,
      error: `decoded whsec_ signing secret must be between ${MIN_OUTBOUND_WHSEC_BYTES} and ${MAX_OUTBOUND_WHSEC_BYTES} bytes`,
    };
  }
  return { ok: true, value: decoded };
}

export function formatSigningSecret(keyBytes: Buffer | Uint8Array): string {
  return `${WEBHOOK_SECRET_PREFIX}${Buffer.from(keyBytes).toString("base64")}`;
}

export function generateOutboundSigningSecret(): GeneratedSigningSecret {
  const keyBytes = randomBytes(SECRET_KEY_BYTES);
  return {
    rawSecret: formatSigningSecret(keyBytes),
    keyBytes,
  };
}
