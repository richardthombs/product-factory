// SPDX-License-Identifier: GPL-3.0-or-later
import MarkdownIt from "markdown-it";

/**
 * Turns Markdown into HTML for the review page. Raw HTML is switched off, so
 * any HTML in the text is shown as text rather than run, and markdown-it
 * refuses links to javascript:, vbscript:, file: and most data: addresses.
 */
const markdown = new MarkdownIt({ html: false, linkify: true });

export function markdownToHtml(text: string): string {
  return markdown.render(text);
}
