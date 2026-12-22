// SPDX-License-Identifier: GPL-3.0-or-later
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { EntityKind } from "../../contract/projectionViewModel.js";
import type { ProjectionStore } from "../projectionStore.js";
import { compareIds, ENTITY_DEPTH, ENTITY_TYPES, type EntityIndex, type IndexedEntity } from "./entityIndex.js";
import { indexOf, toolResult, ToolInputError } from "./queryTools.js";

export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 100;
/** About how many characters of text an extract shows. */
const EXTRACT_LENGTH = 120;

const entityTypeSchema = z.enum(ENTITY_TYPES as [EntityKind, ...EntityKind[]]);
const SEARCHED_TYPES = new Set<string>(ENTITY_TYPES);

function isSearched(entity: IndexedEntity): entity is IndexedEntity & { type: EntityKind } {
  return SEARCHED_TYPES.has(entity.type);
}

const searchInputSchema = z.object({
  query: z.string().describe("Words to find, separated by spaces. An entity matches when its name, description or text contains every word, in any order, ignoring case; a word may be part of a longer word."),
  types: z.array(entityTypeSchema).optional().describe("Only entities of these types."),
  include_deprecated: z.boolean().optional().describe("Include deprecated entities. They are left out by default."),
  limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional().describe(`How many results to return; ${DEFAULT_SEARCH_LIMIT} by default, at most ${MAX_SEARCH_LIMIT}.`),
});
export type SearchInput = z.infer<typeof searchInputSchema>;

const searchOutputSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      type: entityTypeSchema,
      parent_ids: z.array(z.string()).describe("The ids of the entities above it, from the product down."),
      name: z.string().nullable(),
      matched_in: z.enum(["name", "description", "text"]).describe("The field the extract comes from."),
      extract: z.string().describe("Part of that field around the match, with each matching word marked **like this**."),
    }),
  ),
  total_matches: z.number().describe("How many entities matched, including any left out by the limit."),
  more: z.boolean().describe("True when matches were left out because of the limit."),
});
export type SearchOutput = z.infer<typeof searchOutputSchema>;

/**
 * Entities whose name, description or text contains every word of the query,
 * ignoring case. Those whose name contains every word come first; within each
 * group they go from the product down to test scenarios, and in id order within a type.
 */
export function search(index: EntityIndex, input: SearchInput): SearchOutput {
  const words = [...new Set(input.query.toLowerCase().split(/\s+/).filter((word) => word.length > 0))];
  if (words.length === 0) {
    throw new ToolInputError("The query must contain at least one word.");
  }
  const types = input.types ? new Set(input.types) : undefined;
  const matches: Array<{ entity: IndexedEntity & { type: EntityKind }; byName: boolean }> = [];
  for (const entity of index.byId.values()) {
    // Search covers the product model; work packages and deliverables are looked up with get_entity and list_entities.
    if (!isSearched(entity)) {
      continue;
    }
    if ((types && !types.has(entity.type)) || (!input.include_deprecated && entity.deprecation)) {
      continue;
    }
    if (words.every((word) => entity.nameLower.includes(word) || entity.bodyLower.includes(word))) {
      matches.push({ entity, byName: words.every((word) => entity.nameLower.includes(word)) });
    }
  }
  matches.sort(
    (a, b) =>
      Number(b.byName) - Number(a.byName) ||
      ENTITY_DEPTH[a.entity.type] - ENTITY_DEPTH[b.entity.type] ||
      compareIds(a.entity.id, b.entity.id),
  );
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
  return {
    results: matches.slice(0, limit).map(({ entity, byName }) => {
      // The name when it holds every word, or else the description or text, unless only the name matched any.
      const useName = byName || !words.some((word) => entity.bodyLower.includes(word));
      const field = useName ? (entity.name ?? "") : (entity.body ?? "");
      return {
        id: entity.id,
        type: entity.type,
        parent_ids: entity.parentIds,
        name: entity.name,
        matched_in: useName ? "name" : entity.bodyField,
        extract: extractOf(field, words),
      };
    }),
    total_matches: matches.length,
    more: matches.length > limit,
  };
}

/** About EXTRACT_LENGTH characters around the first matching word, with every matching word marked. */
export function extractOf(text: string, words: string[]): string {
  const lower = text.toLowerCase();
  const first = Math.min(...words.map((word) => lower.indexOf(word)).filter((at) => at >= 0));
  let start = 0;
  let end = text.length;
  if (text.length > EXTRACT_LENGTH) {
    start = Number.isFinite(first) ? Math.max(0, first - Math.floor(EXTRACT_LENGTH / 3)) : 0;
    end = Math.min(text.length, start + EXTRACT_LENGTH);
    start = Math.max(0, end - EXTRACT_LENGTH);
    // Start and end at spaces rather than in the middle of words, when there is one nearby.
    const space = text.lastIndexOf(" ", start);
    if (start > 0 && space >= 0 && start - space < 15) start = space + 1;
    const after = text.indexOf(" ", end);
    if (end < text.length && after >= 0 && after - end < 15) end = after;
  }
  // Mark each stretch of text covered by a matching word; overlapping matches are marked once.
  const covered: Array<[number, number]> = [];
  for (const word of words) {
    for (let at = lower.indexOf(word, start); at >= 0 && at < end; at = lower.indexOf(word, at + 1)) {
      covered.push([at, Math.min(at + word.length, end)]);
    }
  }
  covered.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [from, to] of covered) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  let marked = "";
  let at = start;
  for (const [from, to] of merged) {
    marked += `${text.slice(at, from)}**${text.slice(from, to)}**`;
    at = to;
  }
  marked += text.slice(at, end);
  return `${start > 0 ? "…" : ""}${marked}${end < text.length ? "…" : ""}`;
}

export function registerSearchTool(server: McpServer, store: ProjectionStore): void {
  server.registerTool(
    "search",
    {
      title: "Search the product model",
      description:
        "Finds entities whose name, description or text contains every word of a query, in any order and ignoring case. " +
        "Entities whose name contains every word come first. Each result gives the id, type, parent ids and an extract showing the match. " +
        "Deprecated entities are left out unless include_deprecated is true.",
      inputSchema: searchInputSchema,
      outputSchema: searchOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => toolResult(async () => search(indexOf(await store.current()), input)),
  );
}
