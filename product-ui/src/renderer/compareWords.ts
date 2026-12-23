// SPDX-License-Identifier: GPL-3.0-or-later

/** A run of text that is in both versions, only in the earlier one, or only in the later one. */
export type TextPart = { kind: "same" | "removed" | "added"; text: string };

/** Words with the spaces after them, so joining the parts gives back the text exactly. */
function tokens(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** Compares words without the spaces after them, so a word that moves to the end of a line still matches. */
function word(token: string): string {
  return token.trimEnd();
}

/**
 * The differences between two versions of a text, word by word: the longest
 * run of words they share stays as it is, and the rest is marked as removed
 * or added. Neighbouring parts of the same kind are joined, and where both are
 * changed the removed words come before the added ones.
 */
export function compareWords(before: string, after: string): TextPart[] {
  const a = tokens(before);
  const b = tokens(after);
  // shared[i][j] is the number of words a[i..] and b[j..] have in common, in order.
  const shared = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      shared[i][j] = word(a[i]) === word(b[j]) ? shared[i + 1][j + 1] + 1 : Math.max(shared[i + 1][j], shared[i][j + 1]);
    }
  }

  const parts: TextPart[] = [];
  const push = (kind: TextPart["kind"], text: string) => {
    const last = parts.at(-1);
    if (last?.kind === kind) {
      last.text += text;
    } else {
      parts.push({ kind, text });
    }
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && word(a[i]) === word(b[j])) {
      push("same", b[j]);
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && shared[i + 1][j] >= shared[i][j + 1])) {
      push("removed", a[i]);
      i += 1;
    } else {
      push("added", b[j]);
      j += 1;
    }
  }
  return parts;
}
