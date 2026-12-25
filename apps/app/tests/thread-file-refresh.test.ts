import { expect, test } from "bun:test";
import {
  createRefreshConsumer,
  type RefreshIntent,
} from "../src/lib/realtime-refresh";
import type { RealtimeEvent } from "../src/lib/realtime-client";

const CHAT = "50000000-0000-4000-8000-000000000001";
const OTHER_CHAT = "50000000-0000-4000-8000-000000000002";
const THREAD = "60000000-0000-4000-8000-000000000001";

function refreshedBy(
  event: RealtimeEvent,
  threadRootMessageId: string | null,
): readonly RefreshIntent[] {
  const refreshed: RefreshIntent[] = [];
  const consumer = createRefreshConsumer(() => ({
    intents: ["thread", "revisions", "artefacts"],
    handler: (matched) => refreshed.push(...matched),
    context: { conversationId: CHAT, threadRootMessageId, messageId: null },
  }));
  consumer.onEvent(event);
  consumer.flush();
  return refreshed;
}

function checkEnded(conversationId: string): RealtimeEvent {
  return {
    type: "artefact.updated",
    workspaceId: "40000000-0000-4000-8000-000000000001",
    conversationId,
    artefactId: "20000000-0000-4000-8000-000000000001",
  };
}

test("[control:files-thread-refresh] the end of a virus check loads the open thread of its chat again", () => {
  expect(refreshedBy(checkEnded(CHAT), THREAD)).toEqual([
    "artefacts",
    "thread",
  ]);
  expect(refreshedBy(checkEnded(CHAT), null)).toEqual(["artefacts"]);
  expect(refreshedBy(checkEnded(OTHER_CHAT), THREAD)).toEqual(["artefacts"]);
});
