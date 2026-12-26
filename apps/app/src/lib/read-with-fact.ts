import type { ApiCallResult } from "./api-client";

const NEW_FIELDS = ["includeLaterReply", "includeFact"] as const;

export const hasOnlyNewFields = (query: URLSearchParams): boolean =>
  query.size ===
  NEW_FIELDS.filter((field) => query.get(field) === "true").length;

export async function readWithNewFields<T>(
  newFields: readonly string[],
  query: URLSearchParams,
  read: (form: URLSearchParams) => Promise<ApiCallResult<T>>,
): Promise<ApiCallResult<T>> {
  let form = query;
  let result = await read(form);
  for (const field of newFields) {
    if (result.ok || result.status !== 400) break;
    if (!form.has(field)) continue;
    form = new URLSearchParams(form);
    form.delete(field);
    result = await read(form);
  }
  return result;
}

export const readWithFact = <T>(
  query: URLSearchParams,
  read: (form: URLSearchParams) => Promise<ApiCallResult<T>>,
): Promise<ApiCallResult<T>> => readWithNewFields(NEW_FIELDS, query, read);
