import { isDataBlock, type ScheduleMessageResponseDto } from "@nech/contracts";
import { id, oneOf } from "./dto-guards";
import { isRecord, readJsonSafe } from "./shared";

type ScheduleOutcome =
  | {
      readonly kind: "confirmed";
      readonly status: ScheduleMessageResponseDto["status"];
    }
  | { readonly kind: "rejected"; readonly status: number }
  | { readonly kind: "uncertain" };

const isStatus = oneOf("pending", "sent", "cancelled", "held", "failed");

async function attemptSchedule(
  post: () => Promise<Response>,
): Promise<ScheduleOutcome> {
  const res = await post().catch(() => null);
  if (!res) return { kind: "uncertain" };
  if (res.status >= 400 && res.status < 500 && res.status !== 408)
    return { kind: "rejected", status: res.status };
  const receipt = res.ok ? await readJsonSafe(res) : undefined;
  return isRecord(receipt) &&
    id(receipt.scheduledMessageId) &&
    isStatus(receipt.status)
    ? { kind: "confirmed", status: receipt.status }
    : { kind: "uncertain" };
}

export async function submitSchedule(
  post: () => Promise<Response>,
  mode: "schedule" | "check",
): Promise<ScheduleOutcome> {
  const first = await attemptSchedule(post);
  if (mode === "schedule" && first.kind !== "uncertain") return first;
  const result = mode === "check" ? first : await attemptSchedule(post);
  return result.kind === "confirmed" ? result : { kind: "uncertain" };
}

export function parseScheduledPreviews(raw: unknown) {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return undefined;
  const items = [];
  for (const item of raw.items) {
    if (
      !isRecord(item) ||
      item.status !== "pending" ||
      typeof item.scheduledMessageId !== "string" ||
      typeof item.senderParticipantId !== "string" ||
      typeof item.senderDisplayName !== "string" ||
      typeof item.sendAt !== "string" ||
      !Number.isFinite(Date.parse(item.sendAt)) ||
      !Array.isArray(item.blocks)
    )
      return undefined;
    const [block] = item.blocks;
    const text = isDataBlock(block)
      ? (block.title ?? "Structured data")
      : isRecord(block) && block.type === "text"
        ? block.text
        : undefined;
    if (typeof text !== "string") return undefined;
    items.push({
      id: item.scheduledMessageId,
      senderId: item.senderParticipantId,
      sender: item.senderDisplayName,
      time: item.sendAt,
      text,
    });
  }
  return items;
}
export function localDateTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function sendTime(value: string, now: number) {
  const time = new Date(value);
  if (!Number.isFinite(time.getTime()) || localDateTime(time) !== value)
    return null;
  const delay = time.getTime() - now;
  return delay >= 60000 && delay <= 30 * 86400000 ? time.toISOString() : null;
}
export function presetTime(hours: number) {
  const date = new Date();
  if (hours === 1) date.setTime(date.getTime() + 3600000);
  else date.setDate(date.getDate() + hours / 24);
  return localDateTime(date);
}
