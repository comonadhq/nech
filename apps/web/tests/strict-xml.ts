export interface XmlNode {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
  readonly text: string;
}

interface OpenNode extends XmlNode {
  readonly children: XmlNode[];
  text: string;
}

const TOKEN =
  /<(\/?)([a-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
const ATTRIBUTE = /([\w:-]+)="([^"]*)"/g;
const ENTITY = /&(?:(amp|lt|gt|quot|apos);)?/g;
const CHARACTERS: ReadonlyMap<string | undefined, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

function decoded(text: string): string {
  return text.replace(ENTITY, (whole, name?: string) => {
    const character = CHARACTERS.get(name);
    if (character === undefined) throw new Error(`Bare ${whole} in ${text}`);
    return character;
  });
}

export function readXml(source: string): XmlNode {
  const [declaration = "", ...rest] = source.split("?>");
  if (declaration !== '<?xml version="1.0" encoding="utf-8"')
    throw new Error("No XML declaration");
  const body = rest.join("?>").trim();
  const root: OpenNode = { name: "", attributes: {}, children: [], text: "" };
  const open = [root];
  let read = 0;
  for (const match of body.matchAll(TOKEN)) {
    const [whole, close, name = "", attributes = "", empty, text] = match;
    read += whole.length;
    const parent = open.at(-1) ?? root;
    if (text !== undefined) parent.text += decoded(text);
    else if (close === "/") {
      if (parent.name !== name)
        throw new Error(`${name} closes ${parent.name}`);
      open.pop();
    } else {
      const node: OpenNode = {
        name,
        attributes: Object.fromEntries(
          [...attributes.matchAll(ATTRIBUTE)].map(
            ([, key = "", value = ""]) => [key, decoded(value)],
          ),
        ),
        children: [],
        text: "",
      };
      parent.children.push(node);
      if (empty !== "/") open.push(node);
    }
  }
  const [document, ...others] = root.children;
  if (read !== body.length)
    throw new Error(`Not XML: ${body.slice(read, read + 60)}`);
  if (open.length !== 1 || document === undefined || others.length > 0)
    throw new Error("Expected one closed document element");
  return document;
}
