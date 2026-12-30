import type { RealtimeConnectionStatus } from "../../lib/realtime-client";

export const REALTIME_LABEL: Readonly<
  Record<RealtimeConnectionStatus, string>
> = {
  connected: "Live",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  disconnected: "Offline",
  revoked: "Revoked",
};
