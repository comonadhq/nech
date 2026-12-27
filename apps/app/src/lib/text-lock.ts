const VERSION = "v1";
const IV_BYTES = 12;

export interface TextLock {
  readonly lock: (text: string) => Promise<string>;
  readonly open: (locked: string) => Promise<string | null>;
}

function toText(bytes: Uint8Array): string {
  let signs = "";
  for (const byte of bytes) signs += String.fromCharCode(byte);
  return btoa(signs);
}

function toBytes(text: string): Uint8Array<ArrayBuffer> {
  const signs = atob(text);
  const bytes = new Uint8Array(signs.length);
  for (let index = 0; index < signs.length; index += 1)
    bytes[index] = signs.charCodeAt(index);
  return bytes;
}

const fromUrlForm = (key: string): string =>
  key.replaceAll("-", "+").replaceAll("_", "/");

export async function createTextLock(
  key: string,
  personId: string,
): Promise<TextLock | null> {
  if (globalThis.crypto?.subtle === undefined) return null;
  const secret = await crypto.subtle.importKey(
    "raw",
    toBytes(fromUrlForm(key)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const additionalData = new TextEncoder().encode(`${VERSION}:${personId}`);
  return {
    lock: async (text) => {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const locked = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData },
        secret,
        new TextEncoder().encode(text),
      );
      return [VERSION, toText(iv), toText(new Uint8Array(locked))].join(".");
    },
    open: async (locked) => {
      const [version, iv = "", data = "", ...rest] = locked.split(".");
      if (version !== VERSION || rest.length > 0) return null;
      try {
        const text = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: toBytes(iv), additionalData },
          secret,
          toBytes(data),
        );
        return new TextDecoder().decode(text);
      } catch {
        return null;
      }
    },
  };
}
