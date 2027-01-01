import { randomUUID } from "node:crypto";
import type { SecretEnvelope } from "@nech/auth";
import type { TransactionSql } from "postgres";

type StoredSecret = SecretEnvelope & { readonly id: string };

function sealed(): StoredSecret {
  return {
    id: randomUUID(),
    keyId: "test",
    iv: Buffer.alloc(12),
    ciphertext: Buffer.alloc(32),
    authTag: Buffer.alloc(16),
  };
}

export async function saveSecret(
  tx: TransactionSql,
  adapter: string,
  purpose: string,
) {
  const { id, keyId, iv, ciphertext, authTag } = sealed();
  const [row] = await tx<
    { outcome: string }[]
  >`select private.set_adapter_credential_in_tx(${adapter},${purpose},${id},${keyId},${iv},${ciphertext},${authTag}) outcome`;
  return { id, outcome: row?.outcome };
}

export async function saveTelegramBot(
  tx: TransactionSql,
  adapter: string,
  bot: {
    readonly account: string;
    readonly username: string;
    readonly compared?: {
      readonly id: string | null;
      readonly account: string | null;
    };
    readonly token?: StoredSecret;
  },
) {
  const token = bot.token ?? sealed();
  const webhook = sealed();
  const compared = bot.compared ?? { id: null, account: null };
  const [row] = await tx<
    { outcome: string }[]
  >`select private.set_telegram_bot_in_tx(${adapter},${bot.account},${bot.username},${compared.id},${compared.account},
    ${token.id},${token.keyId},${token.iv},${token.ciphertext},${token.authTag},
    ${webhook.id},${webhook.keyId},${webhook.iv},${webhook.ciphertext},${webhook.authTag}) outcome`;
  return { tokenId: token.id, webhookId: webhook.id, outcome: row?.outcome };
}
