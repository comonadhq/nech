import type { ApiCallResult } from "./api-client";

export async function readWithFact<T>(
  query: URLSearchParams,
  read: (form: URLSearchParams) => Promise<ApiCallResult<T>>,
): Promise<ApiCallResult<T>> {
  const result = await read(query);
  if (result.ok || result.status !== 400 || !query.has("includeFact"))
    return result;
  const formForAnOlderApi = new URLSearchParams(query);
  formForAnOlderApi.delete("includeFact");
  return await read(formForAnOlderApi);
}
