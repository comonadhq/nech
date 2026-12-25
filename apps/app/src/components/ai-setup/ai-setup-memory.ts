const UNFINISHED_SETUP_MAX_AGE_MS = 60 * 60 * 1000;

function storageKey(workspaceSlug: string): string {
  return `nech-ai-setup:${workspaceSlug}`;
}

export function rememberSetupStart(
  workspaceSlug: string,
  observedAt: string,
): string {
  try {
    const key = storageKey(workspaceSlug);
    const stored = window.localStorage.getItem(key);
    const age = Date.parse(observedAt) - Date.parse(stored ?? "");
    if (stored !== null && age >= 0 && age < UNFINISHED_SETUP_MAX_AGE_MS) {
      return stored;
    }
    window.localStorage.setItem(key, observedAt);
  } catch {
    return observedAt;
  }
  return observedAt;
}

export function forgetSetupStart(workspaceSlug: string): void {
  try {
    window.localStorage.removeItem(storageKey(workspaceSlug));
  } catch {
    return;
  }
}
