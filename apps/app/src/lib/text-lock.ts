const VERSION = "v1";
const IV_BYTES = 12;

export interface TextLock {
  readonly lock: (text: string) => Promise<string>;
  readonly open: (locked: string) => Promise<string | null>;
}

const toText = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));

const toBytes = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (sign) => sign.charCodeAt(0));

export async function createTextLock(
  key: string,
  personId: string,
): Promise<TextLock> {
  const secret = await crypto.subtle.importKey(
    "raw",
    toBytes(key.replaceAll("-", "+").replaceAll("_", "/")),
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
      return `${toText(iv)}.${toText(new Uint8Array(locked))}`;
    },
    open: async (locked) => {
      const [iv = "", data = ""] = locked.split(".");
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
