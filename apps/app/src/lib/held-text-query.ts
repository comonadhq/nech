import { UUID_PATTERN } from "./return-url";

export const HELD_TEXT_QUERY_NAME = "pendingAnswerId";

export type HeldTextQuery =
  | { readonly ok: true; readonly pendingAnswerId: string | undefined }
  | { readonly ok: false; readonly message: string };

export function parseHeldTextQuery(query: URLSearchParams): HeldTextQuery {
  const id = query.get(HELD_TEXT_QUERY_NAME);
  if (id === null) return { ok: true, pendingAnswerId: undefined };
  return UUID_PATTERN.test(id)
    ? { ok: true, pendingAnswerId: id }
    : { ok: false, message: `invalid ${HELD_TEXT_QUERY_NAME}` };
}
