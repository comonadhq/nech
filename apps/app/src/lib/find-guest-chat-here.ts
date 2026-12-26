import type { GuestChatHere } from "./guest-chat-here";
import {
  decodeGuestSessionCookie,
  getGuestSessionCookieName,
} from "./guest-session-cookie";

export function findGuestChatHere(cookies: {
  readonly get: (name: string) => { readonly value: string } | undefined;
}): GuestChatHere | null {
  const session = decodeGuestSessionCookie(
    cookies.get(getGuestSessionCookieName())?.value,
  );
  if (!session.ok) return null;
  const { conversationName, workspaceName } = session.value;
  return { conversationName, workspaceName };
}
