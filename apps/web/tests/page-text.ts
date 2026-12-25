const HIDDEN = /<(script|style|svg)\b[\s\S]*?<\/\1>/g;
const INLINE_TAG = /<\/?(?:a|b|code|del|em|i|span|strong|time|wbr)\b[^>]*>/g;
const TAG = /<[^>]+>/g;

export function pageText(html: string): string {
  return html
    .replace(HIDDEN, "")
    .replace(INLINE_TAG, "")
    .replace(TAG, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function mainText(html: string): string {
  return pageText(/<main[\s\S]*<\/main>/.exec(html)?.[0] ?? html);
}
