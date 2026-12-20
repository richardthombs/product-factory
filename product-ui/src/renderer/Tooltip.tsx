// SPDX-License-Identifier: GPL-3.0-or-later
import { useId, type ReactNode } from "react";

export type TooltipProps = {
  /** Explanation shown on hover or keyboard focus. */
  content: string;
  /** The element being explained. It is wrapped in a focusable trigger. */
  children: ReactNode;
  className?: string;
};

/**
 * Shows an explanation when the user hovers over or focuses the wrapped element.
 * The trigger is keyboard-focusable and linked to the tooltip with
 * aria-describedby, so screen readers announce the explanation too.
 * Visibility is handled in CSS (.pf-tooltip:hover / :focus-within).
 */
export function Tooltip({ content, children, className }: TooltipProps) {
  const id = useId();
  return (
    <span className={`pf-tooltip${className ? ` ${className}` : ""}`}>
      <span className="pf-tooltip__trigger" tabIndex={0} aria-describedby={id}>
        {children}
      </span>
      <span role="tooltip" id={id} className="pf-tooltip__content">
        {content}
      </span>
    </span>
  );
}
