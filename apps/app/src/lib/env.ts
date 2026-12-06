export const DEFAULT_WEB_ORIGIN = "http://localhost:3700";
export const DEFAULT_API_BASE_URL = "http://127.0.0.1:3701";
export const DEFAULT_SUPABASE_URL = "http://127.0.0.1:55321";

export function getSupabaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    DEFAULT_SUPABASE_URL;
  return new URL(raw).origin;
}

export function getSupabaseAnonKey(): string {
  const raw =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    "";
  if (raw.trim() === "") {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY or SUPABASE_ANON_KEY is required",
    );
  }
  return raw.trim();
}

export function getApiBaseUrl(): string {
  const raw = process.env.NECH_API_URL ?? DEFAULT_API_BASE_URL;
  return new URL(raw).origin;
}
