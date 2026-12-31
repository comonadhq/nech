import { isRecord } from "./shared";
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
    if (
      !isRecord(block) ||
      block.type !== "text" ||
      typeof block.text !== "string"
    )
      return undefined;
    items.push({
      id: item.scheduledMessageId,
      senderId: item.senderParticipantId,
      sender: item.senderDisplayName,
      time: item.sendAt,
      text: block.text,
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
