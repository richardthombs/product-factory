// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from "node:crypto";

/**
 * A block of text that Product Factory owns inside a file it shares with other
 * content, such as AGENTS.md or .gitignore. The block sits between a BEGIN and an
 * END comment line. The BEGIN line names the block, its template version and a
 * hash of the text Product Factory wrote, so a later run can tell an unchanged
 * block, which it may replace, from one edited by hand, which it leaves alone.
 *
 *   <!-- BEGIN product-factory agent-instructions version 1 sha256:0123456789abcdef -->
 *   ...
 *   <!-- END product-factory agent-instructions -->
 */
export type BlockStyle = "html" | "hash";

export type BlockSpec = {
  /** Identifies the block in its delimiters, such as agent-instructions. */
  name: string;
  style: BlockStyle;
  version: number;
  /** The text between the delimiters, with LF line endings. */
  content: string;
};

export type BlockPlan =
  | { action: "create"; text: string }
  | { action: "add"; text: string }
  | { action: "replace"; text: string; fromVersion: number | null }
  | { action: "unchanged" }
  | { action: "edited" }
  | { action: "invalid"; problems: string[] };

const HASH_LENGTH = 16;

export function contentHash(content: string): string {
  return createHash("sha256").update(normalise(content)).digest("hex").slice(0, HASH_LENGTH);
}

export function beginLine(spec: BlockSpec): string {
  return wrap(spec.style, `BEGIN product-factory ${spec.name} version ${spec.version} sha256:${contentHash(spec.content)}`);
}

export function endLine(spec: Pick<BlockSpec, "name" | "style">): string {
  return wrap(spec.style, `END product-factory ${spec.name}`);
}

/**
 * Works out what to do to a file's text, or to a missing file (null), so that
 * it holds the block. Text outside the block is never changed: a new block is
 * added at the end, and a replacement changes only the lines from BEGIN to END.
 * The block is written with the file's own line endings.
 */
export function planBlock(existing: string | null, spec: BlockSpec, options: { replaceEdited?: boolean; newFileEol?: "\n" | "\r\n" } = {}): BlockPlan {
  if (existing === null) {
    return { action: "create", text: renderBlock(spec, options.newFileEol ?? "\n") };
  }

  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = splitLines(existing);
  const begins = lines.flatMap((line, index) => (parseBegin(line.text, spec) ? [index] : []));
  const ends = lines.flatMap((line, index) => (isEnd(line.text, spec) ? [index] : []));

  const problems: string[] = [];
  if (begins.length > 1) {
    problems.push(`it has ${begins.length} BEGIN product-factory ${spec.name} delimiters; keep exactly one block`);
  }
  if (ends.length > 1) {
    problems.push(`it has ${ends.length} END product-factory ${spec.name} delimiters; keep exactly one block`);
  }
  if (begins.length === 1 && ends.length === 0) {
    problems.push(`it has a BEGIN product-factory ${spec.name} delimiter but the END delimiter is missing`);
  }
  if (begins.length === 0 && ends.length === 1) {
    problems.push(`it has an END product-factory ${spec.name} delimiter but the BEGIN delimiter is missing`);
  }
  if (begins.length === 1 && ends.length === 1 && ends[0] < begins[0]) {
    problems.push(`its END product-factory ${spec.name} delimiter comes before its BEGIN delimiter`);
  }
  if (problems.length > 0) {
    return { action: "invalid", problems };
  }

  if (begins.length === 0) {
    const separator = existing.length === 0 ? "" : existing.endsWith("\n") ? eol : `${eol}${eol}`;
    return { action: "add", text: `${existing}${separator}${renderBlock(spec, eol)}` };
  }

  const begin = parseBegin(lines[begins[0]].text, spec)!;
  const current = lines.slice(begins[0] + 1, ends[0]).map((line) => line.text).join("\n");
  const currentContent = current.length > 0 ? `${current}\n` : "";
  const desired = normalise(spec.content);
  if (normalise(currentContent) === desired && begin.version === spec.version && begin.hash === contentHash(desired)) {
    return { action: "unchanged" };
  }
  const editedByHand = begin.hash !== contentHash(currentContent);
  if (editedByHand && !options.replaceEdited) {
    return { action: "edited" };
  }

  // Replace the lines from BEGIN to END, keeping everything before and after byte for byte.
  const start = lines[begins[0]].start;
  const endLineInfo = lines[ends[0]];
  const end = endLineInfo.start + endLineInfo.text.length;
  const block = renderBlock(spec, eol).replace(/(\r?\n)$/, "");
  return { action: "replace", text: `${existing.slice(0, start)}${block}${existing.slice(end)}`, fromVersion: begin.version };
}

/** The block, from BEGIN to END, with a line ending after each line. */
export function renderBlock(spec: BlockSpec, eol: string): string {
  const content = normalise(spec.content).replace(/\n$/, "");
  const lines = [beginLine(spec), ...(content.length > 0 ? content.split("\n") : []), endLine(spec)];
  return `${lines.join(eol)}${eol}`;
}

function wrap(style: BlockStyle, text: string): string {
  return style === "html" ? `<!-- ${text} -->` : `# ${text}`;
}

function parseBegin(line: string, spec: BlockSpec): { version: number | null; hash: string | null } | undefined {
  const inner = unwrap(line.trim(), spec.style);
  if (inner === undefined) {
    return undefined;
  }
  const match = new RegExp(`^BEGIN product-factory ${escape(spec.name)}(?:\\s|$)(.*)$`).exec(inner);
  if (!match) {
    return undefined;
  }
  const version = /\bversion (\d+)\b/.exec(match[1]);
  const hash = /\bsha256:([0-9a-f]+)\b/.exec(match[1]);
  return { version: version ? Number(version[1]) : null, hash: hash ? hash[1] : null };
}

function isEnd(line: string, spec: BlockSpec): boolean {
  const inner = unwrap(line.trim(), spec.style);
  return inner !== undefined && new RegExp(`^END product-factory ${escape(spec.name)}$`).test(inner);
}

function unwrap(line: string, style: BlockStyle): string | undefined {
  if (style === "html") {
    const match = /^<!--\s*(.*?)\s*-->$/.exec(line);
    return match ? match[1] : undefined;
  }
  const match = /^#\s*(.*?)\s*$/.exec(line);
  return match ? match[1] : undefined;
}

/** Each line's text, without its line ending, and where it starts. */
function splitLines(text: string): Array<{ text: string; start: number }> {
  const lines: Array<{ text: string; start: number }> = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    const lineText = text.slice(start, end).replace(/\r$/, "");
    lines.push({ text: lineText, start });
    start = end + 1;
  }
  return lines;
}

function normalise(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
