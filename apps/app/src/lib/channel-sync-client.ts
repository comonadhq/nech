import type {
  ChannelSyncCreateInputDto,
  ChannelSyncListInputDto,
  ChannelSyncUpdateInputDto,
  ChannelSyncSetCredentialsInputDto,
  ChannelSyncListDeliveriesInputDto,
  ChannelSyncApproveDeliveryInputDto,
  ChannelSyncRejectDeliveryInputDto,
} from "@nech/contracts";
import type {
  WorkspaceRouteContext,
  readWorkspaceData,
  writeWorkspaceData,
} from "./api-client";
import { parseSyncList, parseDeliveryList, parseReceipt } from "./channel-sync";

const path = "/v1/channel-syncs";
export function channelSyncClient(
  read: typeof readWorkspaceData,
  write: typeof writeWorkspaceData,
) {
  return {
    list(
      ctx: WorkspaceRouteContext,
      { conversationId }: ChannelSyncListInputDto,
      signal: AbortSignal,
    ) {
      const query = new URLSearchParams();
      if (conversationId) query.set("conversationId", conversationId);
      return read(ctx, signal, path, query, parseSyncList);
    },
    create(
      ctx: WorkspaceRouteContext,
      {
        conversationId,
        provider,
        displayName,
        targetRef,
        team,
        direction,
        aiSyncMode,
      }: ChannelSyncCreateInputDto,
      signal: AbortSignal,
    ) {
      return write(
        ctx,
        signal,
        path,
        {
          conversationId,
          provider,
          displayName,
          targetRef,
          team,
          direction,
          aiSyncMode,
        },
        parseReceipt,
      );
    },
    update(
      ctx: WorkspaceRouteContext,
      {
        syncId,
        displayName,
        direction,
        aiSyncMode,
        status,
      }: ChannelSyncUpdateInputDto,
      signal: AbortSignal,
    ) {
      return write(
        ctx,
        signal,
        path + "/" + encodeURIComponent(syncId),
        { displayName, direction, aiSyncMode, status },
        parseReceipt,
        "PATCH",
      );
    },
    setCredentials(
      ctx: WorkspaceRouteContext,
      { syncId, credentialKind, secret }: ChannelSyncSetCredentialsInputDto,
      signal: AbortSignal,
    ) {
      return write(
        ctx,
        signal,
        path + "/" + encodeURIComponent(syncId) + "/credentials",
        { credentialKind, secret },
        parseReceipt,
      );
    },
    listDeliveries(
      ctx: WorkspaceRouteContext,
      { syncId, status, offset }: ChannelSyncListDeliveriesInputDto,
      signal: AbortSignal,
    ) {
      const query = new URLSearchParams();
      if (syncId) query.set("syncId", syncId);
      if (status) query.set("status", status);
      if (offset !== undefined) query.set("offset", String(offset));
      return read(ctx, signal, path + "/deliveries", query, parseDeliveryList);
    },
    approveDelivery(
      ctx: WorkspaceRouteContext,
      { deliveryId }: ChannelSyncApproveDeliveryInputDto,
      signal: AbortSignal,
    ) {
      return write(
        ctx,
        signal,
        path + "/deliveries/" + encodeURIComponent(deliveryId) + "/approve",
        {},
        parseReceipt,
      );
    },
    rejectDelivery(
      ctx: WorkspaceRouteContext,
      { deliveryId }: ChannelSyncRejectDeliveryInputDto,
      signal: AbortSignal,
    ) {
      return write(
        ctx,
        signal,
        path + "/deliveries/" + encodeURIComponent(deliveryId) + "/reject",
        {},
        parseReceipt,
      );
    },
  };
}
