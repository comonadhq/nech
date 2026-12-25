import { expect, test } from "bun:test";
import type { ProviderSendOptions } from "../src/egress";
import { readTelegramBot, setTelegramWebhook } from "../src/telegram-bot";

test("[control:adapter-provider-time] the two calls of a save have one deadline each, with the DNS time, and end within 8 seconds", async () => {
  const limits: number[] = [];
  const telegram = {
    async providerSend(
      _origin: string,
      _request: object,
      options?: ProviderSendOptions,
    ): Promise<never> {
      limits.push((options?.deadlineMs ?? Infinity) - Date.now());
      throw Error("silent");
    },
  };
  expect(await readTelegramBot(telegram, "111:a", "111")).toEqual({
    kind: "unavailable",
  });
  expect(
    await setTelegramWebhook(telegram, "111:a", {
      url: "https://api.nech.ai/adapters/telegram/1",
      secret: "b",
    }),
  ).toBe(false);
  expect(limits).toHaveLength(2);
  expect(limits.reduce((sum, limit) => sum + limit, 0)).toBeLessThan(8_000);
});
