const nameOf = (pageId: string): string => `nech.page:${pageId}`;

export function holdPage(pageId: string): void {
  try {
    void navigator.locks
      .request(nameOf(pageId), () => new Promise<never>(() => undefined))
      .catch(() => undefined);
  } catch {
    return;
  }
}

export async function isPageOpen(pageId: string): Promise<boolean> {
  try {
    const { held = [] } = await navigator.locks.query();
    return held.some(({ name }) => name === nameOf(pageId));
  } catch {
    return false;
  }
}
