import type { ReactElement } from "react";
import { renderToReadableStream } from "react-dom/server";

export async function serverHtml(page: ReactElement): Promise<string> {
  const stream = await renderToReadableStream(page, {
    progressiveChunkSize: Number.MAX_SAFE_INTEGER,
  });
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll(/<!--.*?-->/g, "");
}
