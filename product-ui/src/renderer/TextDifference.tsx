// SPDX-License-Identifier: GPL-3.0-or-later
import { compareWords } from "./compareWords.js";

export type TextDifferenceProps = {
  before: string;
  after: string;
};

/** Two versions of a text as one, with removed words struck through and added words underlined. */
export function TextDifference({ before, after }: TextDifferenceProps) {
  return (
    <span className="pf-difference">
      {compareWords(before, after).map((part, index) =>
        part.kind === "removed" ? (
          <del key={index} className="pf-difference__removed">
            {part.text}
          </del>
        ) : part.kind === "added" ? (
          <ins key={index} className="pf-difference__added">
            {part.text}
          </ins>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}
