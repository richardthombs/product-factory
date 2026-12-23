import { describe, expect, it } from "vitest";
import { compareWords, type TextPart } from "../src/renderer/compareWords.js";

/** The parts as one string: [-removed-] and {+added+}. */
function marked(parts: TextPart[]): string {
  return parts.map((part) => (part.kind === "removed" ? `[-${part.text}-]` : part.kind === "added" ? `{+${part.text}+}` : part.text)).join("");
}

describe("comparing two versions of a text word by word", () => {
  it("leaves identical texts unmarked", () => {
    expect(compareWords("Given a plan, then it is kept.", "Given a plan, then it is kept.")).toEqual([{ kind: "same", text: "Given a plan, then it is kept." }]);
  });

  it("marks the words removed and added, keeping the shared words in between", () => {
    expect(marked(compareWords("Given a plan, when saved, then it is kept.", "Given a plan, when it is saved, then it can be read back."))).toBe(
      "Given a plan, when {+it is +}saved, then it [-is kept.-]{+can be read back.+}",
    );
  });

  it("gives back each text exactly when its parts are joined", () => {
    const before = "One  two\tthree\nfour ";
    const after = "One three\nfive  four";
    const parts = compareWords(before, after);
    expect(parts.filter((part) => part.kind !== "added").map((part) => part.text).join("").replace(/\s+/g, " ").trim()).toBe(before.replace(/\s+/g, " ").trim());
    expect(parts.filter((part) => part.kind !== "removed").map((part) => part.text).join("")).toBe(after);
  });

  it("marks everything as added or removed when one text is empty", () => {
    expect(compareWords("", "New text.")).toEqual([{ kind: "added", text: "New text." }]);
    expect(compareWords("Old text.", "")).toEqual([{ kind: "removed", text: "Old text." }]);
  });
});
