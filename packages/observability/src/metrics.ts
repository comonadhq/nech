export function createMetrics() {
  const counters = new Map<string, number>();
  const histograms = new Map<
    string,
    { count: number; sum: number; min: number; max: number }
  >();
  return {
    increment(name: string, amount = 1) {
      if (!Number.isFinite(amount) || amount < 0)
        throw new RangeError("invalid counter increment");
      counters.set(name, (counters.get(name) ?? 0) + amount);
    },
    observe(name: string, value: number) {
      if (!Number.isFinite(value)) throw new RangeError("invalid observation");
      const old = histograms.get(name);
      histograms.set(name, {
        count: (old?.count ?? 0) + 1,
        sum: (old?.sum ?? 0) + value,
        min: Math.min(old?.min ?? value, value),
        max: Math.max(old?.max ?? value, value),
      });
    },
    snapshot: () => ({
      counters: Object.fromEntries(counters),
      histograms: structuredClone(Object.fromEntries(histograms)),
    }),
  };
}
