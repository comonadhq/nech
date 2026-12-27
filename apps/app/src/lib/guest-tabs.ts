import { isRecord } from "./shared";

const CHANNEL_NAME = "nech.guest.left";

export interface GuestTabs {
  readonly tellLeft: (contactId: string) => void;
  readonly close: () => void;
}

export function openGuestTabs(
  onLeft: (contactId: string) => void,
): GuestTabs | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    if (isRecord(data) && typeof data.contactId === "string")
      onLeft(data.contactId);
  });
  return {
    tellLeft: (contactId) => channel.postMessage({ contactId }),
    close: () => channel.close(),
  };
}
