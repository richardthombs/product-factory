# CAP-006 implementation plan: Work on the product model through MCP

This plan delivers CAP-006 in four parts, one pull request each. Each part is merged into `main`, with its CI results imported, before the next part starts.

The specification is in `product-model/`: FEAT-042 to FEAT-045, with 9 requirements (REQ-114 to REQ-122) and 28 acceptance criteria (AC-322 to AC-349). Test scenarios are recorded at the start of each part, one for each acceptance criterion the part delivers, so 28 in all.

## Architecture

```text
review-ui process (node:http, one port)
├── /                      the review UI: built files, or Vite when developing
├── /api/projection        the UI's JSON          ─┐
├── /api/projection/stream live updates to pages  ─┤── ProjectionStore: one projection, kept in memory
└── /mcp                   MCP, Streamable HTTP   ─┘    and shared by the UI and MCP
       ├── Host and Origin checks
       ├── query tools:  get_entity, list_entities, search   ── read the ProjectionStore
       └── change tools: one for each create, change, move,  ── run the command's own code, one at a time
                         deprecate and set-status command
```

### The projection store (REQ-121)

Today the server rebuilds the whole projection for every page load and notification. It reuses what it read from unchanged files, but it still replays every event and rebuilds the view model each time. A new `ProjectionStore` in `product-ui/src/server/` keeps the latest result in memory:

- **What it holds:** the `ProjectionResponse` that the UI already uses, an index of every entity by id with its parents' ids, and the search index. All three are built together, so they always agree.
- **The freshness check before every answer:** if nothing changed since the last build, it returns what it holds without reading any file or rebuilding anything. Otherwise it rebuilds through the existing `loadProjection`, whose caches re-read only the files that changed. Part 2 measured checking every file and found it too slow, so the check uses three cheaper signals:
  - **folder timestamps:** the timestamps of the event and test result folders and every folder inside them. They change whenever a file in them is added, removed or replaced, and Git replaces files when it switches branch. Checking them, with the configuration file and Git's `HEAD` file and branch file read directly, took 7 ms on this repository on Windows.
  - **a folder watcher** (`fs.watch`, recursive) for files edited in place, seen within a few milliseconds. On Windows a watcher also reports files that were only read, so a report is ignored when the file's size and timestamps still match what the caches hold, or when it is a folder.
  - **notifications** from the commands, the test reporter and `fetch-test-results`, which mark the projection out of date at once.
- **One build at a time:** callers that arrive while a build is running wait for it, rather than starting their own.
- **Shared:** `/api/projection`, the live-update stream and MCP all use the store. Notifications still trigger an immediate rebuild for open pages.
- **Testability:** the event and test result file caches gain an optional "file read" callback, and the store counts its builds, so a test can show that nothing was read or rebuilt (AC-342).

**Measured in part 2** on the 2,000-event test repository on Windows: checking every file took 282 ms and asking Git for `HEAD` 147 ms, against a 200 ms target. A rebuild took about 500 ms. With the cheaper signals above, a query that needs no rebuild takes 7 to 17 ms end to end.

### The MCP endpoint (FEAT-042)

- **Library:** `@modelcontextprotocol/server` 2.x (Apache-2.0), with no web framework and no Node adapter. Its `createMcpHandler` builds a new `McpServer` for every request and keeps no session. It serves both clients that connect with `initialize` (protocol versions up to 2025-11-25) and clients of the 2026-07-28 version. Each POST to `/mcp` is converted to a standard web `Request`, using what Node 24 already provides, and the `Response` is written back to Node's response object. This is in `product-ui/src/server/mcp/mcpEndpoint.ts`.
- **Responses:** the library's default response mode is used. It answers with JSON or a short event stream, as the client accepts. Choosing JSON only would print a warning and change nothing for these tools.
- **Other methods:** GET to `/mcp` gets 405 (AC-324). DELETE also gets 405, because there are no sessions to end.
- **Host and Origin (REQ-115):** they are checked before the transport sees the request.
  - The allowed names are `localhost`, `127.0.0.1` and `[::1]`, plus the address the server listens on. The library's checks compare host names and ignore the port.
  - A request with no `Origin` header (most non-browser clients) is allowed. A request whose `Origin` names any other site gets 403.
  - The SDK's `hostHeaderValidationResponse` and `originValidationResponse` helpers do the checking.
- **Loopback only for changes:** loopback means a `--host` of `localhost`, a `127.x.x.x` address or `::1`. Any other host, including `0.0.0.0` and `::`, registers only the query tools. A call to a change tool then fails as an unknown tool, and nothing is written.
- **Start-up message:** `review-ui` prints `MCP server running at http://127.0.0.1:5180/mcp` under the UI's address (AC-322).
- **Tool results:** each tool returns its result as `structuredContent` with a declared output schema, and the same JSON as text for clients that read only text. Errors are tool results with `isError: true` and the message, not protocol errors, so agents can read them.

### Query tools (FEAT-044)

They are built from the store's entity index and the view model the UI uses, so MCP and the UI can never disagree.

- **`get_entity { id }`**
  - **Returns:**
    - `id`, `type` (product, capability, feature, requirement, acceptance_criterion or test);
    - `name`, `description` or `text`, as the type has;
    - `parent_ids` from the product down;
    - `child_ids`;
    - `status` and `status_reason` (null for types without a recorded status);
    - `test_status`: coverage, never-run, and the counts for each platform, as the UI shows them;
    - `deprecated` and `deprecated_reason`;
    - `changes`, newest first.
  - **Unknown id:** an error, "AC-999 does not exist".
- **`list_entities { type, beneath?, status?, test_status?, platform?, include_deprecated?, cursor?, limit? }`**
  - **Order and paging:** results are in id order. Ids are compared by number, so REQ-1000 comes after REQ-999.
  - **Cursor:** the last id returned. The next page starts after it, so following cursors returns each match once, even if the model changes between pages.
  - **Page size:** 50 by default, at most 200.
  - **`status`:** applies only to capabilities and features. Using it with another type is an error.
- **`test_status` values:** see decision M1.

### Search (FEAT-045)

- **The index:** built with the projection. For each entity it holds the lower-cased text of its name and its description or text.
- **Matching:** the query is split into words at spaces. An entity matches when every word appears somewhere in its text, ignoring case. See decision M2 for whether a word may be part of a longer word.
- **Order:** entities whose name contains every word come first, then the others. Within each group, results are in id order.
- **Each result:** `id`, `type`, `parent_ids`, and an extract of about 120 characters around the first match, with the match marked by `**`.
- **Size:** 20 results by default, at most 100. Each answer includes `total_matches` and `more: true` when results were left out (AC-349).
- **`types`:** optional; it limits the search to those entity types.

### Change tools (FEAT-043)

Every CLI command already declares its options in a `defineCommand` spec. Change tools are generated from those specs, so the two can't drift apart:

- **One step added to each command:**
  - `CommandSpec` gains an `execute(args)` step that returns the command's result object;
  - `run` becomes `execute` followed by printing.
  - The 22 create, change, move, deprecate and set-status commands are split this way. The output each command prints doesn't change.
- **Generating each tool:**
  - the tool's name is the command's name with underscores (`move-test` becomes `move_test`);
  - each option becomes an argument with its name in underscores: a string, a list of strings for options that may repeat, or true or false for flags;
  - required options are required arguments, and descriptions come from the spec;
  - `--events-root`, `--model-root`, `--actor-type` and `--help` are left out (AC-328);
  - `actor_type` is always `agent`. Without an `actor_id`, the command's own default is used (REQ-117).
- **Calling a tool:** its arguments are turned back into the parsed form the CLI uses, and `execute` runs. The folders come from the server, so the server gains a `--model-root` option that defaults to the configured folder. Because it is the command's own code, it writes the same events and gives the same refusals (AC-329, AC-330). It also rebuilds `product-model/` and sends the usual notification, which updates open pages (AC-331).
- **One at a time (REQ-118):** a single queue in the server runs change tools in turn.

## Decisions

The owner approved M1, M2, M3 and M5 as recommended, and declined M4: `init`'s agent instructions do not mention MCP.

| # | Decision | Recommendation | Alternatives |
|---|---|---|---|
| M1 | What `test_status` in `list_entities` accepts. A node's test status is its coverage, a never-run mark, and one status for each platform. Platforms are never combined. | `no_tests`, `partial_coverage` or `never_run`, or the status on a platform: `all_passed`, `some_passed` or `none_passed`. With `platform`, the platform status must hold on that platform; without it, on any platform. So "find anything failing anywhere" is `test_status: none_passed` or `some_passed`. | Require `platform` for the platform statuses. That is stricter, but agents would have to list the platforms first. |
| M2 | What counts as a word matching in search | Part of a word counts, so `move` finds "moved" and "moves". This is simpler, and agents rarely know the exact form a word takes. | Whole words only. This gives fewer false matches, but misses word forms. |
| M3 | Client used by the tests | `@modelcontextprotocol/client` 2.x as a **development** dependency only, so the tests show that a real MCP client works with the server. It isn't installed by people who install Product Factory. | Raw `fetch` calls with JSON-RPC bodies. That means no extra package, but it doesn't prove that a client works. |
| M4 | Agent instructions written by `init` | **Declined.** The shared block does not mention MCP; it is described only in the READMEs. | One sentence in the shared block about the `/mcp` tools. |
| M5 | Packaged check | Extend the existing packaged review test so it also lists the tools at `/mcp`, which catches a dependency missing from the published package. This is not a new scenario. | No packaged check. |

## How every part is delivered

1. **Review the part's specification** before building it. If a criterion is wrong or unclear, show the current and proposed text and get approval before recording any change.
2. **Start the part:**
   - create a branch;
   - set the part's features to `in_delivery` with `--actor-id claude-opus-5.5`;
   - record one test scenario for each acceptance criterion with `create-test`;
   - commit.
3. **Build the part and its tests.** Test names carry `[TEST-nnn]`. Tests use temporary repositories and free ports, never this repository's events or port 5180.
4. **Check:** run `npm test` (also under Git's `sh`), `npx tsc -p tsconfig.json`, `node product-tools/scripts/licences.mjs --check`, `npm run rebuild` and `npm run reconcile-events -- --base main`.
5. **Update the docs** the part affects: `README.md`, `product-tools/README.md`, `AGENTS.md`, and `docs/configuration.md` if options change.
6. **Open the pull request:** set completed features to `implemented`, commit, and open a pull request labelled `AI-generated`. When CI passes on all three platforms, ask before merging.
7. **After merging:** wait for the `main` CI run, import its results, and confirm with `npm run test-results` that they are labelled `main`.

**Capability status:** CAP-006 is `scoped` now. It becomes `partially_delivered` after part 2 and `delivered` after part 4.

## Part 1: Move to zod 4

**Features:** none. This changes no behaviour, so it needs no specification. **Size:** small.

`@modelcontextprotocol/server` needs zod 4. Moving our own code to zod 4 means only one copy is installed.

- Change `zod` to `^4.2.0` in `package.json`.
- Update the three files that use it (`schemas/events.ts`, `validation/validateEvents.ts` and `delta/gitEvents.ts`). The main change is replacing `z.ZodIssueCode`, which zod 4 deprecates.
- **Done when:**
  - the full suite passes unchanged;
  - `validate-events` reports the same messages for the invalid-event test fixtures as before;
  - the compatibility fixtures still validate.

## Part 2: MCP endpoint, the projection store, and looking things up

**Features:** FEAT-042 (REQ-114, REQ-115) and FEAT-044 (REQ-119, REQ-120, REQ-121). **Size:** large. **Scenarios:** 16 (AC-322 to AC-327, AC-334 to AC-343).

1. **Measure first:** time the freshness check and a rebuild on the 2,000-event test repository on Windows. Choose file checks or folder watching. Stop and report if the target looks out of reach.
2. **The store:** build `ProjectionStore`, with the "file read" callbacks and the build count, and switch `/api/projection` and the live-update stream to it.
3. **The endpoint:** add `@modelcontextprotocol/server` and build the `/mcp` endpoint, with the Host and Origin checks, the 405 answers, the loopback rule and the start-up message.
4. **The tools:** `get_entity` and `list_entities`.
5. **The packaged check** (decision M5).
6. **Docs:**
   - a README section on running the MCP server and adding `http://127.0.0.1:5180/mcp` to a client;
   - what happens on a non-loopback `--host`.

AC-327, about change tools not being offered on a non-loopback server, can be tested in part 2: no change tools exist yet, and none may be listed. Part 4 then extends the same test to cover them.

## Part 3: Search

**Features:** FEAT-045 (REQ-122). **Size:** small. **Scenarios:** 6 (AC-344 to AC-349).

Build the search index in the store and the `search` tool. AC-343's timing test then includes `search`.

## Part 4: Change tools

**Features:** FEAT-043 (REQ-116, REQ-117, REQ-118). **Size:** medium. **Scenarios:** 6 (AC-328 to AC-333).

1. **Split the commands:** add `execute` to `CommandSpec` and split the 22 commands' `main` into `execute` plus printing. Their tests must pass unchanged.
2. **Add the server folders:** a `--model-root` option on `review-ui`.
3. **Generate the tools:** one change tool for each command, from its spec, with the write queue and the actor rule.
4. **Extend the loopback test:** AC-327's test now lists no change tools and refuses a call to one.
5. **Docs:** `AGENTS.md` and the READMEs. This repository's own `AGENTS.md` may mention the tools outside `init`'s block; the shared block stays as it is (decision M4).
