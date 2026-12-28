import { useQuery } from "@tanstack/react-query";
import { knownScopes } from "../../lib/integration-builder-model";
import { fetchConnectionCredentials } from "../connections/connections-api";

export function useConnectionScopes(
  workspaceSlug: string,
  workspaceId: string,
  connectionId: string | undefined,
) {
  const credentials = useQuery({
    queryKey: ["admin-connection-credentials", workspaceId, connectionId],
    enabled: !!connectionId,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      connectionId
        ? fetchConnectionCredentials(workspaceSlug, connectionId, signal)
        : Promise.resolve([]),
  });
  if (!connectionId || !credentials.data || credentials.isError)
    return undefined;
  return knownScopes(credentials.data, credentials.dataUpdatedAt);
}
