import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { restartQueries } from "../src/lib/restart-queries";

test("[control:b03-event-in-first-read] an event during the first read starts a new read, so the older answer never shows", async () => {
  const queryClient = new QueryClient();
  const queryKey = ["entities", "conversation"];
  const reads: ((state: string) => void)[] = [];
  const observer = new QueryObserver(queryClient, {
    queryKey,
    retry: false,
    queryFn: () => new Promise<string>((resolve) => reads.push(resolve)),
  });
  const stop = observer.subscribe(() => undefined);
  try {
    const restarted = restartQueries(queryClient, queryKey);
    await Bun.sleep(0);
    reads[0]?.("open");
    await Bun.sleep(0);
    reads[1]?.("responded");
    await restarted;
    expect(reads).toHaveLength(2);
    expect(observer.getCurrentResult().data).toBe("responded");
  } finally {
    stop();
    queryClient.clear();
  }
});
