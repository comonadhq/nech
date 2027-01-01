import type {
  ConnectionSummaryDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { readJsonSafe } from "../../lib/shared";
import { parseOversightListConversationsResponse } from "../../lib/oversight-model";
import { parseWorkspaceShellView } from "../../lib/workspace-shell-model";
interface Props {
  readonly workspaceSlug: string;
  readonly connection: Pick<
    ConnectionSummaryDto,
    "participantId" | "participantKind"
  >;
  readonly channels: readonly WorkspaceShellChannelDto[];
}
type Channel = Pick<
  WorkspaceShellChannelDto,
  "conversationId" | "name" | "groupPath"
>;

export async function read(url: string, signal: AbortSignal) {
  const res = await fetchWorkspaceApi(url, { cache: "no-store", signal });
  if (!res.ok) throw Error("Unavailable");
  return readJsonSafe(res);
}

export async function eligible(
  { workspaceSlug, connection, channels }: Props,
  signal: AbortSignal,
) {
  const base = "/api/workspaces/" + encodeURIComponent(workspaceSlug);
  const result: Channel[] = [];
  const paths = new Map(channels.map((c) => [c.conversationId, c.groupPath]));
  const id = connection.participantId;
  if (connection.participantKind === "service") {
    for (const channel of channels) {
      if (channel.archivedAt) continue;
      const view = parseWorkspaceShellView(
        await read(
          base + "/shell?members=1&conversationId=" + channel.conversationId,
          signal,
        ),
      );
      if (
        view?.activeConversation?.members.some(
          (member) =>
            member.participantId === id && member.conversationRole !== "guest",
        )
      )
        result.push(channel);
    }
  } else {
    const params = new URLSearchParams({
      agentParticipantId: id,
      includeMemberConversations: "true",
      limit: "50",
    });
    for (;;) {
      const page = parseOversightListConversationsResponse(
        await read(base + "/oversight/conversations?" + params, signal),
      );
      if (!page) throw Error("Invalid channel list");
      for (const room of page.conversations) {
        if (room.archivedAt || !room.name || !room.kind.endsWith("_channel"))
          continue;
        if (
          room.members.some(
            (m) =>
              m.participantId === id &&
              m.active &&
              m.conversationRole !== "guest",
          )
        )
          result.push({
            conversationId: room.conversationId,
            name: room.name,
            groupPath:
              room.groupPath === undefined
                ? (paths.get(room.conversationId) ?? null)
                : room.groupPath,
          });
      }
      if (!page.hasMore || !page.nextCursor) break;
      params.set("cursor", page.nextCursor);
    }
  }
  return result;
}
