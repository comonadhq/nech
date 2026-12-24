import type { QueryClient, QueryKey } from "@tanstack/react-query";

export async function restartQueries(
  queryClient: Pick<QueryClient, "cancelQueries" | "invalidateQueries">,
  queryKey: QueryKey,
): Promise<void> {
  await queryClient.cancelQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey });
}
