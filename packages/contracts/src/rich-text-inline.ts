import {
  detectLinkHostHint,
  isWorkflowStatusTag,
  resolveRichLink,
  RICH_TEXT_LIMITS,
  sanitizeLinkLabelText,
  shortenUrlLabel,
  shouldHideRawMentionIds,
  trimBareUrl,
  WORKFLOW_STATUS_TAGS,
  type RichInline,
  type RichLinkDecision,
  type RichMentionAtom,
  type RichPhrase,
  type RichTextPolicy,
} from "./rich-text-links";

export { shouldHideRawMentionIds };

export interface SourceLine {
  readonly text: string;
  readonly start: number;
}

export interface ParseBudgetState {
  nodes: number;
  limitExceeded: boolean;
  atom: number;
  leading: boolean;
  readonly atoms: readonly RichMentionAtom[];
  readonly policy: RichTextPolicy;
}

export function pushTextRun(out: RichInline[], text: string): void {
  if (text === "") return;
  const last = out.at(-1);
  if (last?.kind === "text") {
    out[out.length - 1] = { kind: "text", text: last.text + text };
  } else {
    out.push({ kind: "text", text });
  }
}

function appendInline(out: RichInline[], nodes: readonly RichInline[]): void {
  for (const node of nodes) {
    if (node.kind === "text") pushTextRun(out, node.text);
    else out.push(node);
  }
}

function sanitizePhrases(
  nodes: readonly RichPhrase[],
  policy: RichTextPolicy,
): RichPhrase[] {
  const hideIds = shouldHideRawMentionIds(policy);
  return nodes.map((node) => {
    switch (node.kind) {
      case "text": {
        const text = hideIds
          ? sanitizePlainMentionIds(node.text, policy)
          : node.text;
        return { kind: "text", text: sanitizeLinkLabelText(text) };
      }
      case "code": {
        const text = hideIds
          ? sanitizePlainMentionIds(node.text, policy)
          : node.text;
        return { kind: "code", text: sanitizeLinkLabelText(text) };
      }
      case "strong":
      case "emphasis":
      case "strikethrough":
        return {
          kind: node.kind,
          children: sanitizePhrases(node.children, policy),
        };
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  });
}

function countPhraseNodes(nodes: readonly RichPhrase[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1;
    if (
      node.kind === "strong" ||
      node.kind === "emphasis" ||
      node.kind === "strikethrough"
    ) {
      count += countPhraseNodes(node.children);
    }
  }
  return count;
}

function phrasesPlainText(nodes: readonly RichPhrase[]): string {
  let text = "";
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
      case "code":
        text += node.text;
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        text += phrasesPlainText(node.children);
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return text;
}

function pushPhrase(out: RichPhrase[], phrase: RichPhrase): void {
  if (phrase.kind === "text") {
    if (phrase.text === "") return;
    const last = out.at(-1);
    if (last?.kind === "text") {
      out[out.length - 1] = { kind: "text", text: last.text + phrase.text };
      return;
    }
  }
  out.push(phrase);
}

function toPhrases(
  nodes: readonly RichInline[],
  rawBareLabels?: ReadonlyMap<RichInline, string>,
): RichPhrase[] {
  const out: RichPhrase[] = [];
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
      case "code":
        pushPhrase(out, node);
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        pushPhrase(out, {
          kind: node.kind,
          children: toPhrases(node.children, rawBareLabels),
        });
        break;
      case "external_link":
      case "workspace_link": {
        const rawLabel = rawBareLabels?.get(node);
        if (rawLabel !== undefined) {
          pushPhrase(out, { kind: "text", text: rawLabel });
        } else {
          for (const child of node.children) pushPhrase(out, child);
        }
        break;
      }
      case "channel_link":
        pushPhrase(out, { kind: "text", text: node.text });
        break;
      case "mention":
        pushPhrase(out, { kind: "text", text: node.label });
        break;
      case "status":
        pushPhrase(out, { kind: "text", text: `[${node.tag}]` });
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return out;
}

type Token =
  | { readonly kind: "node"; readonly node: RichInline }
  | {
      readonly kind: "delimiter";
      readonly mark: string;
      readonly length: number;
      readonly opens: boolean;
      readonly closes: boolean;
    };

interface DelimiterFrame {
  readonly mark: string;
  readonly origLength: number;
  readonly canClose: boolean;
  length: number;
  children: RichInline[];
  depth: number;
}

function inlineMarkDepth(nodes: readonly (RichInline | RichPhrase)[]): number {
  let max = 0;
  for (const node of nodes) {
    switch (node.kind) {
      case "strong":
      case "emphasis":
      case "strikethrough":
        max = Math.max(max, 1 + inlineMarkDepth(node.children));
        break;
      case "external_link":
      case "workspace_link":
        max = Math.max(max, inlineMarkDepth(node.children));
        break;
      case "text":
      case "code":
      case "channel_link":
      case "mention":
      case "status":
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return max;
}

function resolveMarks(
  tokens: readonly Token[],
  state: ParseBudgetState,
): RichInline[] {
  const root: DelimiterFrame = {
    mark: "",
    origLength: 0,
    canClose: false,
    length: 0,
    children: [],
    depth: 0,
  };
  const stack: DelimiterFrame[] = [root];
  const open = new Map<string, number>();
  const openersBottom = new Map<string, number>();
  const top = (): DelimiterFrame => stack.at(-1) ?? root;
  const add = (mark: string, by: number): void => {
    open.set(mark, (open.get(mark) ?? 0) + by);
  };
  const clampBottoms = (): void => {
    for (const [key, value] of openersBottom) {
      if (value > stack.length) {
        openersBottom.set(key, stack.length);
      }
    }
  };
  const collapse = (index: number): void => {
    const target = stack[index] ?? root;
    for (const frame of stack.splice(index + 1)) {
      add(frame.mark, -1);
      pushTextRun(target.children, frame.mark.repeat(frame.length));
      appendInline(target.children, frame.children);
      target.depth = Math.max(target.depth, frame.depth);
    }
    clampBottoms();
  };

  for (const token of tokens) {
    if (token.kind === "node") {
      if (token.node.kind === "text") {
        pushTextRun(top().children, token.node.text);
      } else {
        top().children.push(token.node);
        top().depth = Math.max(top().depth, inlineMarkDepth([token.node]));
      }
      continue;
    }

    let left = token.length;
    const bottomKey = `${token.mark}:${token.opens ? 1 : 0}:${token.length % 3}`;
    while (token.closes && left > 0 && (open.get(token.mark) ?? 0) > 0) {
      const floor = Math.max(1, openersBottom.get(bottomKey) ?? 1);
      let index = stack.length - 1;
      for (; index >= floor; index -= 1) {
        const candidate = stack[index];
        if (candidate === undefined || candidate.mark !== token.mark) continue;
        if (
          (token.mark === "*" || token.mark === "_") &&
          (candidate.canClose || token.opens) &&
          (candidate.origLength + token.length) % 3 === 0 &&
          (candidate.origLength % 3 !== 0 || token.length % 3 !== 0)
        ) {
          continue;
        }
        break;
      }
      if (index < floor) {
        openersBottom.set(bottomKey, stack.length);
        break;
      }
      collapse(index);
      const frame = top();
      const use = frame.length >= 2 && left >= 2 ? 2 : 1;
      left -= use;
      frame.length -= use;
      if (frame.depth >= RICH_TEXT_LIMITS.markDepth) {
        state.limitExceeded = true;
        return [];
      }
      const kind =
        token.mark === "~"
          ? "strikethrough"
          : use === 2
            ? "strong"
            : "emphasis";
      state.nodes += 1;
      if (state.nodes > RICH_TEXT_LIMITS.nodes) {
        return [];
      }
      const wrapped: RichInline[] = [{ kind, children: frame.children }];
      const depth = frame.depth + 1;
      if (frame.length === 0) {
        stack.pop();
        add(frame.mark, -1);
        appendInline(top().children, wrapped);
        top().depth = Math.max(top().depth, depth);
        clampBottoms();
      } else {
        frame.children = wrapped;
        frame.depth = depth;
      }
    }

    if (left === 0) continue;
    if (token.opens) {
      stack.push({
        mark: token.mark,
        origLength: token.length,
        canClose: token.closes,
        length: left,
        children: [],
        depth: 0,
      });
      add(token.mark, 1);
    } else {
      pushTextRun(top().children, token.mark.repeat(left));
    }
  }

  collapse(0);
  return root.children;
}

function demoteNonLeadingStatus(
  nodes: readonly RichInline[],
  seen: { visible: boolean },
): RichInline[] {
  const out: RichInline[] = [];
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        if (node.text.trim() !== "") seen.visible = true;
        pushTextRun(out, node.text);
        break;
      case "status":
        if (seen.visible) {
          pushTextRun(out, `[${node.tag}]`);
        } else {
          seen.visible = true;
          out.push(node);
        }
        break;
      case "strong":
      case "emphasis":
      case "strikethrough":
        out.push({
          kind: node.kind,
          children: demoteNonLeadingStatus(node.children, seen),
        });
        break;
      case "code":
      case "external_link":
      case "workspace_link":
      case "channel_link":
      case "mention":
        seen.visible = true;
        out.push(node);
        break;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  }
  return out;
}

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

function indexBacktickRuns(text: string): Map<number, number[]> {
  const runsByLength = new Map<number, number[]>();
  for (const match of text.matchAll(/`+/g)) {
    const length = match[0].length;
    let list = runsByLength.get(length);
    if (list === undefined) {
      list = [];
      runsByLength.set(length, list);
    }
    list.push(match.index);
  }
  return runsByLength;
}

type LinkDestinationResult =
  | { readonly kind: "none" }
  | { readonly kind: "overflow" }
  | {
      readonly kind: "parsed";
      readonly raw: string;
      readonly end: number;
      readonly title?: string | undefined;
    };

function readLinkDestination(text: string, at: number): LinkDestinationResult {
  const limit = text.length;
  let i = at;
  const skipWs = (): void => {
    let sawNewline = false;
    while (i < limit) {
      const ch = text[i] ?? "";
      if (ch === " " || ch === "\t") {
        i += 1;
      } else if (ch === "\n" && !sawNewline) {
        sawNewline = true;
        i += 1;
      } else {
        break;
      }
    }
  };
  skipWs();
  const angle = text[i] === "<";
  if (angle) i += 1;
  let raw = "";
  let rawLength = 0;
  let overflow = false;
  let depth = 0;
  for (; i < limit; i += 1) {
    const ch = text[i] ?? "";
    if (ch === "\n") {
      if (angle) return { kind: "none" };
      break;
    }
    if (
      ch === "\\" &&
      i + 1 < limit &&
      ASCII_PUNCTUATION.test(text[i + 1] ?? "")
    ) {
      rawLength += 1;
      if (rawLength > RICH_TEXT_LIMITS.destinationLength) {
        overflow = true;
      } else {
        raw += text[i + 1] ?? "";
      }
      i += 1;
      continue;
    }
    if (angle && ch === "<") return { kind: "none" };
    if (angle ? ch === ">" : ch === " " || ch === "\t") break;
    if (!angle && ch === "(") {
      depth += 1;
      if (depth > RICH_TEXT_LIMITS.destinationParens) return { kind: "none" };
    }
    if (!angle && ch === ")") {
      if (depth === 0) break;
      depth -= 1;
    }
    rawLength += 1;
    if (rawLength > RICH_TEXT_LIMITS.destinationLength) {
      overflow = true;
    } else {
      raw += ch;
    }
  }
  if (!angle && depth !== 0) return { kind: "none" };
  if (angle) {
    if (text[i] !== ">") return { kind: "none" };
    i += 1;
  }
  const beforeSpace = i;
  skipWs();
  let title: string | undefined;
  const opener = text[i];
  if (i > beforeSpace && (opener === '"' || opener === "'" || opener === "(")) {
    const closer = opener === "(" ? ")" : opener;
    i += 1;
    let buf = "";
    let closed = false;
    let sawBlankLine = false;
    while (i < limit) {
      const ch = text[i] ?? "";
      if (ch === "\n") {
        let probe = i + 1;
        while (probe < limit && (text[probe] === " " || text[probe] === "\t")) {
          probe += 1;
        }
        if (text[probe] === "\n") {
          sawBlankLine = true;
          break;
        }
        buf += "\n";
        i += 1;
        continue;
      }
      if (
        ch === "\\" &&
        i + 1 < limit &&
        ASCII_PUNCTUATION.test(text[i + 1] ?? "")
      ) {
        buf += text[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (opener === "(" && ch === "(") {
        break;
      }
      if (ch === closer) {
        closed = true;
        i += 1;
        break;
      }
      buf += ch;
      i += 1;
    }
    if (!closed || sawBlankLine) return { kind: "none" };
    title = buf;
    skipWs();
  }
  if (text[i] !== ")") return { kind: "none" };
  if (overflow) return { kind: "overflow" };
  return title !== undefined
    ? { kind: "parsed", raw, end: i + 1, title }
    : { kind: "parsed", raw, end: i + 1 };
}

const SPACE = /\s/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const UNICODE_WORD_BEFORE = /[\p{L}\p{M}\p{N}_/#&]/u;
const CHANNEL_PATTERN =
  /#([a-z0-9][a-z0-9-]{0,62})(?![\p{L}\p{M}\p{N}_-]|\.[A-Za-z0-9])/iuy;
const STATUS_PATTERN = new RegExp(
  `\\[(${WORKFLOW_STATUS_TAGS.join("|")})\\](?=[*_~]*(?:[ \\t\\n]|$))`,
  "y",
);

function previousCodePoint(text: string, index: number): string {
  if (index <= 0) return " ";
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return text.slice(index - 2, index);
    }
  }
  return text[index - 1] ?? " ";
}

function nextCodePoint(text: string, index: number): string {
  if (index >= text.length) return " ";
  const high = text.charCodeAt(index);
  if (high >= 0xd800 && high <= 0xdbff && index + 1 < text.length) {
    const low = text.charCodeAt(index + 1);
    if (low >= 0xdc00 && low <= 0xdfff) {
      return text.slice(index, index + 2);
    }
  }
  return text[index] ?? " ";
}
const BARE_URL_PATTERN = /(?:https?:\/\/|mailto:)[^\s<>"`]+/iy;
const BARE_URL_SCHEME = /(?:https?:\/\/|mailto:)/iy;
const BARE_URL_RUN = /[^\s<>"`]+/y;
const RAW_ID_MENTION_PATTERN =
  /@\[nech:p:([0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12})\]/y;
const RAW_ID_MENTION_GLOBAL =
  /@\[nech:p:([0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12})\]/g;
const RAW_MENTION_TOKEN_GLOBAL =
  /(?:(?:\\?@|%40)?(?:\\?\[|%5[bB]))?(?:n|%6[eE])(?:e|%65)(?:c|%63)(?:h|%68)(?:\\?:|%3[aA])(?:p|%70)(?:\\?:|%3[aA])([0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12})(?:\\?\]|%5[dD])?/g;

export function sanitizePlainMentionIds(
  text: string,
  policy: RichTextPolicy,
): string {
  const labels = policy.plainMentionLabels;
  if (!shouldHideRawMentionIds(policy)) {
    if (!text.includes("@[nech:p:")) {
      return text;
    }
    return text.replace(
      RAW_ID_MENTION_GLOBAL,
      (_full: string, id: string) =>
        labels?.get(id.toLowerCase()) ?? "@Participant",
    );
  }
  if (!text.includes("nech") && !text.includes("%")) {
    return text;
  }
  return text.replace(RAW_MENTION_TOKEN_GLOBAL, (full: string, id: string) => {
    const label = labels?.get(id.toLowerCase()) ?? "@Participant";
    if (
      full.startsWith("@") ||
      full.startsWith("\\@") ||
      full.startsWith("%40")
    ) {
      return label;
    }
    return label.replace(/^@/, "");
  });
}

function sanitizeInlineMentionIds(
  nodes: readonly RichInline[],
  policy: RichTextPolicy,
): RichInline[] {
  return nodes.map((node) => {
    switch (node.kind) {
      case "text":
        return {
          kind: "text",
          text: sanitizePlainMentionIds(node.text, policy),
        };
      case "code":
        return {
          kind: "code",
          text: sanitizePlainMentionIds(node.text, policy),
        };
      case "strong":
      case "emphasis":
      case "strikethrough":
        return {
          kind: node.kind,
          children: sanitizeInlineMentionIds(node.children, policy),
        };
      case "external_link":
      case "workspace_link":
      case "channel_link":
      case "mention":
      case "status":
        return node;
      default: {
        const unhandled: never = node;
        return unhandled;
      }
    }
  });
}

export function parseInlineLines(
  lines: readonly SourceLine[],
  state: ParseBudgetState,
  inTableCell = false,
): RichInline[] {
  const atoms = new Map<number, RichMentionAtom>();
  let text = "";
  for (const [index, line] of lines.entries()) {
    if (index > 0) text += "\n";
    const local = text.length;
    text += line.text;
    for (
      let atom = state.atoms[state.atom];
      atom !== undefined && atom.start < line.start + line.text.length;
      atom = state.atoms[++state.atom]
    ) {
      if (
        atom.start >= line.start &&
        atom.end <= line.start + line.text.length
      ) {
        atoms.set(local + atom.start - line.start, atom);
      }
    }
  }

  const { policy } = state;
  const backtickRuns = indexBacktickRuns(text);
  const backtickCursor = new Map<number, number>();
  const findCodeClose = (from: number, length: number): number | undefined => {
    const list = backtickRuns.get(length);
    if (list === undefined) return undefined;
    let cursor = backtickCursor.get(length) ?? 0;
    while (cursor < list.length && (list[cursor] ?? -1) < from) {
      cursor += 1;
    }
    backtickCursor.set(length, cursor);
    return list[cursor];
  };
  const tokens: Token[] = [];
  const brackets: number[] = [];
  const rawBareLabels = new Map<RichInline, string>();
  let plain = "";
  let emittedStatus = false;
  let bareRunStart = -1;
  let bareRunEnd = -1;
  let bareRunStops: Int32Array | null = null;
  const bareUrlStop = (at: number): number => {
    if (at < bareRunStart || at >= bareRunEnd || bareRunStops === null) {
      BARE_URL_RUN.lastIndex = at;
      const run = BARE_URL_RUN.exec(text)?.[0];
      if (run === undefined) return at;
      bareRunStart = at;
      bareRunEnd = at + run.length;
      const stops = new Int32Array(run.length + 1);
      stops[run.length] = bareRunEnd;
      for (let k = run.length - 1; k >= 0; k -= 1) {
        const c = text[at + k];
        if (c === "\\" || c === "]") {
          stops[k] = at + k;
        } else if (c === "[") {
          const inner = stops[k + 1] ?? bareRunEnd;
          stops[k] =
            inner < bareRunEnd && text[inner] === "]"
              ? (stops[inner - at + 1] ?? bareRunEnd)
              : inner;
        } else {
          stops[k] = stops[k + 1] ?? bareRunEnd;
        }
      }
      bareRunStops = stops;
    }
    return bareRunStops[at - bareRunStart] ?? bareRunEnd;
  };

  const flushPlain = (): void => {
    if (plain !== "") {
      tokens.push({ kind: "node", node: { kind: "text", text: plain } });
      state.nodes += 1;
      plain = "";
    }
  };

  const emitNode = (value: RichInline): void => {
    flushPlain();
    tokens.push({ kind: "node", node: value });
    state.nodes += 1;
    state.leading = false;
  };

  const emitLink = (
    decision: RichLinkDecision,
    rawChildren: readonly RichPhrase[],
    isBare: boolean,
    rawDestination: string,
  ): boolean => {
    const cleanChildren = sanitizePhrases(rawChildren, policy);
    const visibleLabel = phrasesPlainText(cleanChildren);
    switch (decision.kind) {
      case "external": {
        const children: readonly RichPhrase[] =
          visibleLabel.trim() === ""
            ? [{ kind: "text", text: shortenUrlLabel(decision.href) }]
            : cleanChildren;
        const hostHint = isBare
          ? undefined
          : detectLinkHostHint(visibleLabel, decision.href);
        state.nodes += countPhraseNodes(children);
        const node: RichInline = {
          kind: "external_link",
          href: decision.href,
          children,
          ...(hostHint !== undefined ? { hostHint } : {}),
          ...(isBare ? { bare: true as const } : {}),
        };
        if (isBare && brackets.length > 0) {
          rawBareLabels.set(node, rawDestination);
        }
        emitNode(node);
        return true;
      }
      case "workspace": {
        const children: readonly RichPhrase[] =
          visibleLabel.trim() === ""
            ? [{ kind: "text", text: decision.href }]
            : cleanChildren;
        const hostHint = isBare
          ? undefined
          : detectLinkHostHint(visibleLabel, decision.href);
        state.nodes += countPhraseNodes(children);
        const node: RichInline = {
          kind: "workspace_link",
          href: decision.href,
          children,
          ...(hostHint !== undefined ? { hostHint } : {}),
        };
        if (isBare && brackets.length > 0) {
          rawBareLabels.set(node, rawDestination);
        }
        emitNode(node);
        return true;
      }
      case "withheld":
        if (visibleLabel.trim() === "") {
          emitNode({
            kind: "text",
            text: sanitizeLinkLabelText(rawDestination),
          });
        } else {
          for (const child of cleanChildren) emitNode(child);
        }
        return true;
      case "refused":
        return false;
      default: {
        const unhandled: never = decision;
        return unhandled;
      }
    }
  };

  for (let i = 0; i < text.length;) {
    if (state.nodes > RICH_TEXT_LIMITS.nodes || state.limitExceeded) break;
    const ch = text[i] ?? "";

    if (ch === "`") {
      let end = i;
      while (text[end] === "`") end += 1;
      const length = end - i;
      const close = findCodeClose(end, length);
      if (close === undefined) {
        plain += "`".repeat(length);
        i = end;
        state.leading = false;
        continue;
      }
      const rawBody = text.slice(i + length, close).replaceAll("\n", " ");
      const body = inTableCell ? rawBody.replaceAll("\\|", "|") : rawBody;
      const unwrapped =
        body.startsWith(" ") && body.endsWith(" ") && body.trim() !== ""
          ? body.slice(1, -1)
          : body;
      emitNode({
        kind: "code",
        text: shouldHideRawMentionIds(policy)
          ? sanitizePlainMentionIds(unwrapped, policy)
          : unwrapped,
      });
      i = close + length;
      continue;
    }

    const atom = atoms.get(i);
    if (atom !== undefined && policy.allowInternalWorkspaceLinks) {
      if (atom.participantId === null) {
        plain += atom.label;
        state.leading = false;
      } else {
        emitNode({
          kind: "mention",
          participantId: atom.participantId,
          label: atom.label,
          text: text.slice(i, i + atom.end - atom.start),
          href: `/w/${encodeURIComponent(policy.workspaceSlug)}/agents?participantId=${encodeURIComponent(atom.participantId)}`,
        });
      }
      i += atom.end - atom.start;
      continue;
    }

    if (ch === "@") {
      RAW_ID_MENTION_PATTERN.lastIndex = i;
      const rawMention = RAW_ID_MENTION_PATTERN.exec(text);
      if (rawMention !== null) {
        const uuid = (rawMention[1] ?? "").toLowerCase();
        plain += policy.plainMentionLabels?.get(uuid) ?? "@Participant";
        state.leading = false;
        i += rawMention[0].length;
        continue;
      }
    }

    if (ch === "\\" && ASCII_PUNCTUATION.test(text[i + 1] ?? "")) {
      plain += text[i + 1] ?? "";
      i += 2;
      state.leading = false;
      continue;
    }

    if (
      (ch === "h" || ch === "H" || ch === "m" || ch === "M") &&
      !/[\p{L}\p{M}\p{N}]/u.test(previousCodePoint(text, i))
    ) {
      let raw: string | undefined;
      if (brackets.length > 0) {
        BARE_URL_SCHEME.lastIndex = i;
        const scheme = BARE_URL_SCHEME.exec(text)?.[0];
        if (scheme !== undefined) {
          const stop = bareUrlStop(i);
          if (bareRunEnd > i + scheme.length && text[stop] !== "\\") {
            raw = text.slice(i, stop);
          }
        }
      } else {
        BARE_URL_PATTERN.lastIndex = i;
        raw = BARE_URL_PATTERN.exec(text)?.[0];
      }
      if (raw !== undefined) {
        if (atoms.size > 0) {
          for (let at = i + 1; at < i + raw.length; at += 1) {
            if (atoms.has(at)) {
              raw = raw.slice(0, at - i);
              break;
            }
          }
        }
        const trimmed = trimBareUrl(raw);
        if (trimmed.length > RICH_TEXT_LIMITS.destinationLength) {
          state.limitExceeded = true;
          return [];
        }
        if (trimmed.length > 0) {
          const decision = resolveRichLink(trimmed, policy);
          const label =
            decision.kind === "external"
              ? shortenUrlLabel(decision.href)
              : decision.kind === "workspace"
                ? shortenUrlLabel(trimmed)
                : trimmed;
          if (
            !emitLink(decision, [{ kind: "text", text: label }], true, trimmed)
          ) {
            plain += trimmed;
            state.leading = false;
          }
          i += trimmed.length;
          continue;
        }
      }
    }

    if (
      ch === "#" &&
      policy.allowInternalWorkspaceLinks &&
      text[i - 1] !== "#" &&
      !UNICODE_WORD_BEFORE.test(previousCodePoint(text, i))
    ) {
      CHANNEL_PATTERN.lastIndex = i;
      const found = CHANNEL_PATTERN.exec(text);
      const slug = found?.[1]?.toLowerCase();
      if (
        found !== null &&
        slug !== undefined &&
        policy.accessibleChannelSlugs.has(slug)
      ) {
        emitNode({
          kind: "channel_link",
          text: found[0],
          href: `/w/${encodeURIComponent(policy.workspaceSlug)}/channels/${slug}`,
        });
        i += found[0].length;
        continue;
      }
    }

    if (ch === "[") {
      if (state.leading) {
        STATUS_PATTERN.lastIndex = i;
        const matchedTag = STATUS_PATTERN.exec(text)?.[1];
        if (isWorkflowStatusTag(matchedTag)) {
          emittedStatus = true;
          emitNode({ kind: "status", tag: matchedTag });
          i += matchedTag.length + 2;
          continue;
        }
      }
      flushPlain();
      brackets.push(tokens.length);
      tokens.push({ kind: "node", node: { kind: "text", text: "[" } });
      state.nodes += 1;
      i += 1;
      state.leading = false;
      continue;
    }

    if (ch === "]") {
      flushPlain();
      const opener = brackets.pop();
      const target: LinkDestinationResult =
        opener !== undefined && text[i + 1] === "("
          ? readLinkDestination(text, i + 2)
          : { kind: "none" };
      if (target.kind === "overflow") {
        state.limitExceeded = true;
        return [];
      }
      if (opener !== undefined && target.kind === "parsed") {
        const decision = resolveRichLink(target.raw, policy);
        if (decision.kind === "refused") {
          plain += text.slice(i, target.end);
          i = target.end;
          continue;
        }
        const children = toPhrases(
          resolveMarks(tokens.splice(opener).slice(1), state),
          rawBareLabels,
        );
        if (state.limitExceeded) {
          return [];
        }
        if (emitLink(decision, children, false, target.raw)) {
          brackets.length = 0;
          if (target.title !== undefined && target.title.trim() !== "") {
            const cleanTitle = sanitizeLinkLabelText(
              shouldHideRawMentionIds(policy)
                ? sanitizePlainMentionIds(target.title, policy)
                : target.title,
            );
            if (cleanTitle.trim() !== "") {
              plain += ` (${cleanTitle})`;
            }
          }
          i = target.end;
          continue;
        }
      }
      plain += "]";
      i += 1;
      state.leading = false;
      continue;
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      const before = previousCodePoint(text, i);
      let end = i;
      while (text[end] === ch) end += 1;
      const length = end - i;
      const after = nextCodePoint(text, end);
      const leftFlank =
        !SPACE.test(after) &&
        (!PUNCTUATION.test(after) ||
          SPACE.test(before) ||
          PUNCTUATION.test(before));
      const rightFlank =
        !SPACE.test(before) &&
        (!PUNCTUATION.test(before) ||
          SPACE.test(after) ||
          PUNCTUATION.test(after));
      const opens =
        ch === "_"
          ? leftFlank && (!rightFlank || PUNCTUATION.test(before))
          : leftFlank;
      const closes =
        ch === "_"
          ? rightFlank && (!leftFlank || PUNCTUATION.test(after))
          : rightFlank;
      if ((opens || closes) && (ch !== "~" || length === 2)) {
        flushPlain();
        tokens.push({ kind: "delimiter", mark: ch, length, opens, closes });
        state.nodes += 1;
      } else {
        plain += text.slice(i, end);
        state.leading = false;
      }
      i = end;
      continue;
    }

    plain += ch;
    i += 1;
    if (state.leading && !SPACE.test(ch)) state.leading = false;
  }

  flushPlain();
  if (state.limitExceeded) {
    return [];
  }
  const resolvedMarks = resolveMarks(tokens, state);
  if (state.limitExceeded) {
    return [];
  }
  const resolved = emittedStatus
    ? demoteNonLeadingStatus(resolvedMarks, { visible: false })
    : resolvedMarks;
  if (
    state.leading &&
    resolved.some((node) => node.kind !== "text" || node.text.trim() !== "")
  ) {
    state.leading = false;
  }
  return shouldHideRawMentionIds(policy)
    ? sanitizeInlineMentionIds(resolved, policy)
    : resolved;
}
