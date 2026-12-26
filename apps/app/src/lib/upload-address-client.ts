import { sentFilename, type UploadAnswer } from "./upload-address";

const UPLOAD_ADDRESS_PATH = "/v1/artefacts/upload-address";

function parsedBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function lookAtUploadAddress(
  apiOrigin: string,
  token: string,
  signal: AbortSignal,
): Promise<UploadAnswer> {
  const start = performance.now();
  try {
    const response = await fetch(apiOrigin + UPLOAD_ADDRESS_PATH, {
      headers: { Authorization: `Bearer ${token}` },
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal,
    });
    return {
      kind: "answer",
      status: response.status,
      retryAfter: response.headers.get("Retry-After"),
      body: parsedBody(await response.text()),
    };
  } catch {
    return { kind: "no_answer", afterMs: performance.now() - start };
  }
}

export function sendFile(
  apiOrigin: string,
  token: string,
  file: File,
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<UploadAnswer> {
  const start = performance.now();
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    const noAnswer = () =>
      resolve({ kind: "no_answer", afterMs: performance.now() - start });
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable)
        onPercent(Math.floor((event.loaded / event.total) * 100));
    });
    request.addEventListener("load", () =>
      resolve({
        kind: "answer",
        status: request.status,
        retryAfter: request.getResponseHeader("Retry-After"),
        body: parsedBody(request.responseText),
      }),
    );
    request.addEventListener("error", noAnswer);
    request.addEventListener("abort", noAnswer);
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.open("PUT", apiOrigin + UPLOAD_ADDRESS_PATH);
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.setRequestHeader(
      "X-Nech-Filename",
      encodeURIComponent(sentFilename(file.name)),
    );
    request.send(file);
  });
}
