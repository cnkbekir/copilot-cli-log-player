# AGENTS.md: a guide to working in this repo

The user-facing introduction is in `README.md` (`README.tr.md` in Turkish). This file is for a developer or coding agent who will change the code.

## What it does

It reads a GitHub Copilot CLI session log (`~/.copilot/session-state/<id>/events.jsonl`, one JSON event per line) and produces a **single-file, dependency-free HTML teaching player**. Intended use: a trainer stepping through it with ←/→ on a projector.

- Node 18+, no dependencies (there is no `package.json` either). The generated HTML needs no internet (no CDN, fonts or libraries).
- **One parser:** `copilot_log_parser.js`. Both the Node builder (`copilot_log_player.mjs`) and the plugin path in the browser use it. Until December 2026 there was also a Python version (its last state is in the player repo at `4edec84`); because the JS was written to produce exactly the same data, the helpers that imitate Python are still there: a length is a count of code points (`L`, `slice`), `round` rounds half to even, JSON text is `pyJson`, `x or y` also treats an empty list/dict as false (`or_`, `truthy`), numbers written as `30000.0` in the log are kept as `PyFloat`. These decide the output; if you want to change them, accept the difference in `examples/demo-expected.json` knowingly.
- **Plugin (`plugin.json`, `skills/replay/`):** Agent Plugins 1.0 format. The `/replay` skill (called `/oynat` up to 0.2.0) has the model run a script; `replay.sh` (awk) and `replay.ps1` (compatible with Windows PowerShell 5.1, must be saved as UTF-8 with BOM) replace the marker lines `//__PARSER__`, `//__EVENTS__`, `//__SETTINGS__`, `//__LANGS__` in the template with files (`//__LANGS__` becomes `{"en": <en.json>, "tr": <tr.json>}`, sorted by file name); a `<` in the raw log is written as `\u003c` (the JSON value is unchanged, the page can't break). The data is built in the browser by `dataFromEvents()`. The scripts reach the template, parser and `locales/` folder at the root through `../..`; if you move these files, update the scripts too. Pages go to `~/.copilot/replay/<id>.html` (up to 0.3.0: `~/.copilot/oynatici/`, older pages stay there).
- The UI is in **English and Turkish**; code, comments and command-line options are in English (old Turkish option and URL names still work as aliases, see "Old names"). The parser writes no sentences; it writes message keys and parameters (`{"k": "...", "p": {...}}`); the text comes from `locales/<lang>.json` and is formatted in the template at display time (see "Language and message format" below).

## Files and data flow

```
events.jsonl
   │  read()          turns lines into JSON events
   │  splitPrompts()  splits the events into user prompts
   ▼
build()              builds a "step" list for every prompt   (all in copilot_log_parser.js)
   │  json → in place of /*__DATA__*/null in copilot_player_template.html
   ▼
single-file HTML (data + CSS + vanilla JS)
```

| File | Role |
|---|---|
| `copilot_player_template.html` | The whole player. Data is embedded in the line `const DATA = /*__DATA__*/null \|\| dataFromEvents();`; do not change this placeholder or the four marker lines above it. The language files go into the `<script type="application/json" id="langs">` block, the formatter is in the `<script id="format">` block. |
| `locales/tr.json`, `locales/en.json` | All text of the UI and the parser's messages, with nested keys. Keys and placeholders must be the same in both files (the test checks). |
| `copilot_log_parser.js` | The parser: `read`, `splitPrompts`, `build(events)` → `{model, ratio, prompts:[{no, text, summary, steps:[...]}]}`, `cost(u)` cost table (one `type` per row: `input`, `cache_read`…), `clean` (home folder → `~`), `systemSections` (splits the system prompt into its top-level XML sections). UMD: `require` in Node, `CopilotParser` in the browser. It must not contain a script end tag or an HTML comment start (in comments either); the test checks. |
| `copilot_log_player.mjs` | Main entry, the Node builder: `--list`, `--prompts`, `--title`, `--monthly-credits`, `-o`, `--json [--pretty]` (data only, with message objects). `--list` and `--prompts` print plain English text. |
| `plugin.json`, `skills/replay/` | Copilot plugin: `SKILL.md` (English; the model answers in the user's language), `replay.sh`, `replay.ps1`. Output in `~/.copilot/replay/<id>.html`. Script options: `--sessions`, `--no-open`. |
| `.github/plugin/marketplace.json` | Makes the repo a plugin marketplace (`source: "./"`, the plugin is at the repo root). Keep its version equal to `plugin.json`. For a user-visible change (e.g. the command name) bump both together. |
| `README.md`, `README.tr.md` | English and Turkish README; if you change one, change the other. |
| `examples/make_demo_log.mjs` | Generates an entirely made-up demo log (`examples/demo-events.jsonl`) with English prompts. The README images come from it. |
| `examples/demo-expected.json` | The expected parser output for the demo log. The smoke test compares against it every time. |
| `tests/smoke.test.mjs` | Smoke test (`node --test`). |
| `docs/svg_wrap.mjs` | Wraps each README PNG in an SVG (see "Testing", step 5). |

### Step structure

```json
{"from": "cli", "to": "llm", "level": 1, "label": {"k": "llm.call.label", "p": {"n": 2}},
 "title": {"k": "llm.call.title", "p": {"n": 2}}, "description": {"k": "llm.call.text", "p": {...}},
 "kind": "llm|return|tool|hook|main|normal", "details": [ block, ... ]}
```

- `label`, `title`, `description`, the `label` of detail blocks, summary table cells and every other field to be translated is a **message object** (`{k, p}`, see "Language and message format"). Content from the log (prompt text `prompts[].text`, tool output, file paths, model names) is plain text; a field can be either, and the template's `tx()` draws both.

- Columns (participants): `user, cli, hooks, llm, side, tools, skill, host, mcp, agent`. `host` = external tools on the VS Code side (`external_tool.*`), `side` = a small model separate from the main model (`model.*` events), `agent` = subagent.
- `level` (1–5) is the earliest level at which the step is shown. In the template, `lane()` folds the `skill/host/mcp/agent` columns into `tools` below level 4; the flow never breaks at any level.
- **Ordering:** every step gets an event order key (`_k`) when it is built, and at the end the prompt's steps are (stably) sorted by it. Steps produced in one LLM turn share the order of that turn's `assistant.turn_start` (keeping their inner order); subagent steps, errors and remaining hooks take their own event order; the final "reply" step is always last.
- `model` (optional): the model that really made that LLM call. For main calls `session.usage_record.usage.modelDisplayName` (else `model`), for subagent calls its own usage record, for the side model `model.turn_started`. For a failed subagent call with no usage record, the requested model as `{"k": "model.requestedNotRun", "p": {"model": …}}` ("… (requested, didn't run)"). Steps coming back from the LLM (tool_call, reply) inherit the model of the last call before them. The template shows it as a "Model:" line in the bottom panel, and in the caption of the LLM/Side LLM box as the model of the latest call so far; because the model changes in auto mode and in subagents, the session-level `DATA.model` alone is not enough.
- `details` blocks: plain text `{label, text, highlight?, level?}`, LLM input `{kind:"context", ...}`, summary table `{kind:"summary", label, rows:[[k,v]], level}`. `text` is plain text if it comes from the log, or a `content.truncated` / `content.moreLines` message if shortened (the `text` parameter is the actual content).
- The context block: `{kind:"context", total, cache_read, cache_written, cache_ttl, tools, tool_count, system, system_sections:[{name, token}], history, items, scaling, limit, cost, tool_list?:{loaded, deferred}}`; items `{role (user|assistant|tool|skill|hidden), title, text, full?, token, new, level?, estimate?}`; cost `{total, rows:[{type, label, token, unit, amount}]}`.

### Language and message format

**Message object:** `{"k": "tool.run.title", "p": {"name": "bash"}}` (en.json: `"Tool runs: {name}"`). `k` is a dotted path in `locales/<lang>.json`; `p` is optional. A parameter value can be a number, text, boolean, array (joined with " · ") or again a message object. In the parser it is built with `M(k, p)`. **Numbers are written unformatted**; the language file picks the format. Numbers written as `1.0` in the log come as text through `S(v)` and are written with `{x, number}`, keeping their digits, with the language's decimal separator.

**Language file format** (a small subset of ICU MessageFormat, in the template's `<script id="format">`, `CopilotFormat`):

| Syntax | Meaning |
|---|---|
| `{name}` | Parameter. A message object is drawn in that language; a number is `String(n)`; the `<temp file>` marker is replaced with `content.tempFile`. |
| `{n, number}` | The language's number format (grouped). |
| `{n, number, integer\|credits\|usd\|usdmin2\|seconds\|percent}` | Integer; 3 decimals (AI credits); dollars with at most 2 significant digits; dollars with at least 2 decimals; seconds with 1 decimal; percent with at most 3 decimals. All round half to even (`halfEven`), the same as the old Python output. |
| `{n, number, ::.00##}` | At least 2, at most 4 decimals. |
| `{n, plural, =0 {…} one {# item} other {# items}}` | `Intl.PluralRules`; `#` is the number itself (grouped). |
| `{x, select, true {…} harness {…} other {…}}` | Choice by text or boolean. |

The apostrophe (`'`) is a plain character; unlike ICU it doesn't start an escape. A language file's own information: `lang.name`, `lang.short` (button), `lang.intl` (`Intl` locale code), `lang.switchTo` (the button's tooltip), `lang.current` (`#live` when the language changes). Fixed UI text lives under `ui.*`, `level.*`, `lane.<column>.name|sub`, `role.*`, `theme.*`.

**Adding a new language:** copy `locales/en.json` to `locales/<code>.json`, translate the values (not the keys or the parameter names inside `{…}`; you can replace the `plural` branches with `one`/`few`/`many`… according to the language's rules), fill in the `lang.*` fields. Nothing else is needed: the Node builder and both scripts embed every `*.json` file in the folder, the template picks the language from the browser's language, and `L` and the language button cycle through the languages. `node --test` checks that keys and placeholders are the same in every language. Check that the header fits (below) in that language too.


### How the message list sent to the LLM is built

The "request sent to the LLM" **does not exist** in the log as one event. For every `assistant.turn_start`, all `user.message` (`transformedContent`), `assistant.message` (text + `toolRequests`), `tool.execution_complete`, `skill.invoked` and `system.notification` events before it are collected in order. Events belonging to a subagent (those carrying `agentId`) don't enter the main conversation; the subagent's calls are built separately from its own events. Whatever was added after the previous call gets `new: true`.

### Token counts: measured and estimated

| Value | Source |
|---|---|
| Call input/output, read from / written to the cache | `session.usage_record.usage` (measured) |
| Tool definitions | `toolTokenCount`, `availableToolCount` (measured) |
| Context window limit | `maxPromptTokens` (per call; the main model and a subagent may differ, e.g. gpt-6-luna 272 k, MAI Code 2 Flash 922 k). In the template, "Context window: N% full" on the summary line. Missing in older logs → not shown. |
| System prompt | `inputTokens − toolTokenCount` of the first call (there is no history yet) |
| Characters-per-token ratio | `(len(system) + len(first transformedContent)) / system_token` |
| Section and message tokens | Characters ÷ ratio (**estimate**; shown with `≈` in the UI) |
| Skill list | The `<available_skills>` block, one row per `<location>` tag of each skill (sdk, project, plugin, user, mcp) (`skillGroups`). Plugin names and tool schemas are not in the log: tokens per plugin and MCP server can't be derived. The template shows the 14 largest sections and the skill rows, and sums the rest in one row. |
| The invisible part of the conversation | Measured conversation (`input − tool definitions − system`) − estimate of the visible messages. `scaleTo()` makes this a separate `role:"hidden"` row; if the estimate is bigger than the measured value it shrinks the estimates proportionally. So the messages always add up to the measured value in every call. |
| Cost | `copilotUsage.tokenDetails`: `tokenCount × costPerBatch / batchSize` = nanoAIU. Verified to be consistent with `totalNanoAiu`. |
| AI credits / dollars | nanoAIU ÷ 10⁹ = AI credits (the example in the GitHub Copilot SDK docs; the docs say "verify against your bill"), 1 credit = $0.01 (billing docs). With `--monthly-credits`, the share of the monthly allowance. If you change these conversions, write the source into the note in the UI too. |

## Pitfalls in the log (these caused bugs before)

1. **The hooks that start a prompt come before `user.message`** (`userPromptSubmitted`, `userPromptTransformed`). So `splitPrompts` closes a prompt at the `hook.end` event of the `agentStop` hook and adds the events in between to the next prompt.
2. **`session.usage_checkpoint` is written AFTER the `agentStop` that closes the prompt.** So the split rule gives it to the next prompt. For the premium request difference, the **first** checkpoint after the prompt's last event is compared with the **last** checkpoint before the user message.
3. **A session can be reopened** (`session.shutdown` → `session.resume`). If a prompt's events contain `session.resume`, what comes before it (e.g. the `sessionEnd` hook) doesn't belong to that prompt.
4. **The input of the `preMcpToolCall` hook has no `toolCallId`.** It is tied to the MCP `tool.execution_start` event closest in time. With parallel MCP calls it may pair wrongly (not yet tested with an example).
5. **MCP tools** are recognized by `mcpServerName`, `mcpToolName`, `mcpTransport` in `tool.execution_start`. VS Code side tools are recognized by an `external_tool.requested` event with the same `toolCallId`.
6. **Large tool results** stand in the log only as "Output too large… Saved to: /var/folders/…". `clean()` makes this path `<temp file>`.
7. **Older CLI versions** (before spring 2026) have no hook, skill, MCP or `cacheWriteTokens`/`copilotUsage` fields. Without these fields the code doesn't show the related sections; it **must not crash**.
8. **Encrypted reasoning blocks:** `assistant.message.encryptedContent` (6–18 k characters per reply; in 1.0.122 and later `reasoningBlocks.blocks[].encrypted_content`, ≈9 k characters; `reasoningOpaque` is only the block's 488-character id; `encryptedReasoning()` recognizes both) are sent back to later calls but can't be read. They are the main source (~60% in a real log) of the large gap between measured conversation tokens and the visible messages.
9. **The `ask_user` tool:** the LLM asks the user a question; the answer comes as a `human_response.recorded` event (same `toolCallId`). The player shows this as a "question" arrow to the Developer column and an "answer" arrow back.
10. **Tools that didn't start / didn't finish:** calls that are in `toolRequests` but have no `tool.execution_start` are shown as "(didn't run)" (rejected, blocked by a hook or cancelled), those that started but have no `tool.execution_complete` as "no result", those with `success: false` as "error".
11. **One LLM turn can contain more than one `assistant.message`** (e.g. first reasoning parts with empty content, then text). Turns are built by collecting the messages between `assistant.turn_start`/`turn_end` (`turns()`, `merged()`); pairing messages with turns in order gives wrong results.
12. **Subagent events carry `agentId` at the top level.** The subagent's task is also a `user.message` (`source: "agent-…"`); it must not open a new prompt. `splitPrompts` adds these events to the prompt in which the `subagent.started` event came (even if they come after the main agent's turn has closed).
13. **A subagent can run in the background.** The `task` tool returns at once with "Agent started in background"; the main agent ends its turn (`agentStop`). When the subagent finishes, the CLI sends `system.notification` (`kind.agentId`), then adds a `read_agent` call itself **without an LLM call** (an `assistant.message` written outside a turn, `toolCallId` in UUID form) and opens a new turn for the main agent. The notification reopens the prompt that started the subagent.
14. **A subagent can run on another model** (`session.usage_record.usage.model`; in auto mode it may differ from the model in the settings). That's why the characters-per-token ratio is computed separately from the subagent's own first call.
15. **Errors:** `session.error` (e.g. `400 model_not_supported`) and `subagent.failed`. A failed subagent's turn has no `session.usage_record`.
16. **Models whose cache-write price is 0** (e.g. MAI Code 2 Flash): in `tokenDetails` the `costPerBatch` of the `cache_write` row is 0 and `cacheWriteTokens` is written as 0 too; the part that enters the cache is paid at the normal price in the `input` row, and the next call reads it as `cache_read`. The template's `freeCacheWrite()` tells this from the unit price; the cache bar says "Regular input" instead of "Uncached input" and leaves out the note that cache writes pay the write price. In the demo log the subagent's model (`SUB_PRICE`) is like this.
17. The `events.jsonl` format is not documented by GitHub. Tested with Copilot CLI `1.0.114`; a `1.0.122` log written by the VS Code Agent Host (11 December 2026) was processed too.
18. **The VS Code Agent Host writes to the same place:** `~/.copilot/session-state/<id>/events.jsonl`; the client is written only in `workspace.yaml` in the same folder (`client_name: vscode-agent-host`), not in the events (`session.start.clientName` is empty). Because the player reads only `events.jsonl`, the Harness box always says "Copilot CLI".
19. **Events new in 1.0.122:** `session.tool_baseline` (`model`, `surface`, `tools: [{name, deferred}]`: the tool list at the start of the session and which tools are deferred; every call of the main agent gets the last list before that call's usage record as `tool_list: {loaded, deferred}`, shown in the template as the "Tool list" expandable box; not for subagents. In the demo log the ui-docs MCP tools are deferred, which is why the tool count is 25: the 24 built-in tools and `issues-search-issues`, a tool of the second MCP server that is loaded from the start) and `session.info` (`infoType`, `message`; deliberately not shown). `session.auto_mode_resolved` now carries `selectionReason`, `categoryScores`, `candidateModels`, `availableModels`.
20. **When the same skill is loaded a second time** (e.g. the model calls the `skill` tool again after the `/replay` skill was loaded) the log doesn't write the content again: `skill.invoked_ref` carries only `contentId` (`sha256:…`), `contentLength`, `trigger` (`agent-invoked`); the `skill.context_delivered_ref` after it shows that the content entered the context again. The content is taken from the earlier `skill.invoked` with the same name and length (the hash isn't checked); if none is found only the length is shown. First seen: the VS Code Copilot harness, 11 December 2026.

## Template (HTML/JS) rules

- **State:** `st = {p, lvl, i}` (example, level, step), `ui = {theme, zoom, panelHidden, panelHeight, expandAll, notesHidden, view, lang}`.
- **Language (`ui.lang`: the language file's name, e.g. `tr`, `en`):** the default follows `navigator.languages` in order, the first whose prefix matches a language file (`tr-TR` → `tr`; if none matches, `en`), then localStorage, last `#lang=` (only an existing language is accepted). The `L` key and the `btn-lang` button cycle through the languages; the button shows the next language's `lang.short` and is hidden if there's only one language. `applyLang()` rewrites the fixed text (and `<html lang>`), `render()` the rest. The data doesn't depend on the language: there is one expected output, formatted at draw time. Helpers: `t(k, p)` UI text, `tx(v)` a value from the data (a message object or plain text from the log), `nf(n, style)` and `fmt(n)` numbers. **If you add new text to the UI or the parser, add its key to every language file**; the smoke test checks that every key used in the template and the demo data exists in every language and that no Turkish letters remain in English (it finds the template's keys with a regular expression: write them as `t("…")`). The user's own words in “quotes” and content from the log are not translated. The `langs` and `format` blocks must not contain a script end tag or an HTML comment start.
- **Two views:** `ui.view` is `"sequence"` (sequence diagram, default) or `"map"` (2D). In map mode `render()` calls `renderMap()`; the counter, `#live` and the bottom panel go through `renderCommon()`, shared by both views. The map layout is the fixed centers in the `MAP` table (the same layout as the Excalidraw scenes); if you add a column, give it a position there too. Arrows leave not from the box center but from ports on the edge facing the target (`ports`, `edgePath`): an S curve from the bottom/top edge between different rows, a straight line between side-by-side boxes, a U underneath if there's a box in between on the same row. The ports on one edge are spread evenly in the left-to-right order of the neighbours; so arrows leaving the same edge don't cross. If there is also an arrow the other way, out and back run parallel with a fixed offset; the label is pushed to the arrow's own side. On past arrows the `×N` badge shows how many times that arrow was used up to that step (the badge is on the arrow's own side too; the current arrow has no badge, it has its label). At level 3+ the LLM call label gets `context.total` as "· N k tokens". Because the boxes are computed with `lane()`, level folding is the same in both views. The dot following the current arrow is SMIL `animateMotion`; since the CSS reduced-motion rule doesn't stop SMIL, it isn't added at all if `REDUCED` matches. In SVG, colors must be given with `style`, not with the `fill="var(..)"` attribute. localStorage keys are `copilot-player`, `copilot-player-ui`; every access is inside `try/catch`.
- **Opening with a URL** (`#example=&level=&step=&panel=&notes=&theme=&present=&view=&lang=&guide=`, `view` is `sequence` or `map`, `guide=1` opens the guide) is applied after localStorage and overrides it. The README images are taken with it.
- `render()` **recreates** the rows at every step. The focus must be read **before** the rows are removed (`hadRowFocus`), otherwise keyboard focus is lost.
- **Accessibility (settled with a ui-ux-pro-max review, don't break it):**
  - The color tokens (`--c-*`) are also used as text; at least 5:1 against the background in both themes. When adding a color, compute the contrast.
  - On selected buttons the text color is `--on-accent`, on colored pills and bars `--on-c` (dark text in the dark theme).
  - Roving tabindex on rows: only the current row has `tabindex=0`, `aria-current="step"`. Enter/Space selects.
  - The global Space/Enter handler doesn't act while focus is on a button/summary/`[role=button]`/`[role=separator]`.
  - Only the `#live` region announces to screen readers ("Step n / m: title"); don't make the panel `aria-live`.
  - `prefers-reduced-motion` is supported; if you add animation, follow it.
  - Icons are inline SVG, one icon family (Phosphor line style), no emoji. `aria-label`, and `aria-pressed` where needed, are mandatory on icon buttons.
- **Terms:** the UI (in both languages) uses VS Code's own terms: harness, tool, tool call, subagent, context, cache, system prompt, agent loop. In Turkish, general words stay Turkish (çağrı, maliyet, düşünce). Use these terms when adding text.
- **Turkish text (`locales/tr.json`):** avoid suffixes that change with the number (instead of `%99'i` / `%99'u` write "%99 kadarı"). Don't format numbers yourself: give the message the raw number and use `{n, number}` or `plural` in the language file.
- **The header fits by measuring itself, not by `@media` width breakpoints** (fonts and languages differ in width, and the presentation zoom goes up to 2×): `fitHeader()` runs on every render and resize. While the header overflows or the title is cut it drops the "Level" word (`no-labels`), then the level name (`no-lvl`); the prompt button narrows before the title does (`header>#prompt-btn`, at least 240 px, 170 px while presenting; its "Prompt 2 / 4" count is never dropped, it is what says there are more prompts); if it still overflows, the header wraps onto two lines (`wrap`). Outside presentation mode it also wraps when less than 60 px of the title is left. At the default 1.3× zoom the header must still be one line at 1100 px in presentation mode (effective width ≈846 px); the shortcuts button is hidden there to make room. If you add a button to the header, measure `header.scrollWidth === header.clientWidth` and `documentElement.scrollWidth === clientWidth` at 1100–1920 px, in both languages, in presentation mode at 1.3× and 2×. `grid-template-columns: minmax(0,1fr)` on the `body` grid is needed; without it the page overflows sideways.
- **Guide (`#help`, a native `<dialog>`):** the `?` button and the `?` key open it; it also opens by itself on the first visit (no `copilot-player-guide` key in localStorage and no `#…` in the address, so slides and screenshots never get it) and with `#guide=1`. It holds a language choice in its header, the prompt list (`promptButtons()`, the same rows as the header's list; more than four scroll inside their box) (one button per language, named in that language; hidden when there is one language), a three-sentence introduction, an arrow legend, the level list, the view choice and the shortcuts (`ui.hint`, split on " · "; folded on the first visit). **The level list is counted from the data, not written by hand** (`levelRows()`): for each level, the columns that first appear at it in the current example and the number of steps it shows; a click picks the level and, like the language and view choices, leaves the dialog open (the page behind changes at once; "Start", Esc, the close button or the backdrop closes it). Only level 3 has a fixed text (`ui.guideLevel3`), because it adds panel detail, not columns; if a level starts to add something other than columns or steps, say so there. While the dialog is open the other shortcuts don't act. While presenting, its `max-height`/`max-width` are divided by the zoom. If you add a shortcut, add it to `ui.hint` in every language and to both READMEs.
- **Prompt picker (`#prompt-btn`, `#prompts`):** the session's prompts are what the user typed, so the page calls them prompts, not examples (the URL parameter stays `example`, the state stays `st.p`). The header button shows a chat bubble, "Prompt 2 / 4" (position in the page, not `p.no`, which keeps the log's numbering under `--prompts`) and the text; it opens a modal `<dialog>` with one row per prompt: number, the whole text (`promptFull()`: from the first step, because `p.text` is cut to 60 characters), LLM and tool call counts. A click opens that prompt and closes the list; in the guide the same click leaves the guide open and recounts the level list. Don't turn it back into a `<select>`: its options can't wrap or carry a second line.
- **MCP servers:** a step that calls an MCP tool carries `server`, `transport` and `tool` (plain text from `mcpServerName`, `mcpTransport`, `mcpToolName`). `mcpSeen()` collects the servers called up to the current step, the latest last (not the session's total: the page must not say what hasn't happened yet). The MCP column/box shows the latest server's name as its subtitle (like the model under LLM); once a server was called it is a button that opens `#servers` (name, transport, call count, tools); with two or more it is drawn as a stack with a count badge (at most two cards behind, whatever the count). There is one box however many servers there are: the layout and the arrows don't change. Opened by click or Enter/Space, never by hover (projector, touch). Servers that are configured but never called are not in the log. The demo log's example 3 calls two servers (`ui-docs` over http, `issues` over stdio).
- **After the last row** (sequence view, `.row-end`): "N more steps at higher levels · show all" when the level hides steps of this example (goes to level 5), and "Next example" when there is one. They are not `.row` elements; the row index must stay equal to the step index.
- **Upcoming rows** fade only the arrow; the label uses `--muted`, so it stays readable (the whole row at 38% opacity was 1.7–1.9:1).
- **Bottom panel:** the context summary (`.ctxhead`) is sticky only while there is room (`fitCtxHead()`, class `unstuck` otherwise); in presentation mode on a laptop it would cover the messages. The step's title and model (`.phead`) stay stuck to the top of the panel, the context summary below them (`--phead-h`); together they may take at most half of the panel, otherwise the summary scrolls. "Expand all" (`#btn-expand`) is an icon button in the panel's right padding (68 px); keep that gutter free so the button never covers content.

## Old names

Up to 0.3.0 the code, options and URL parameters were Turkish. The old names are still accepted; don't remove these aliases:

| Where | New | Old (still works) |
|---|---|---|
| `copilot_log_player.mjs` (`ALIASES`) | `--prompts`, `--title`, `--monthly-credits`, `--pretty` | `--promptlar`, `--baslik`, `--aylik-kredi`, `--guzel` |
| `replay.sh`, `replay.ps1` | `--sessions`, `--no-open` | `--oturumlar`, `--acma` |
| URL hash (`HASH_OLD` in the template) | `example, level, step, notes, theme, present, view, lang`; `view=map\|sequence` | `ornek, seviye, adim, aciklama, tema, sunum, gorunum, dil`; `harita\|sira` (`VIEW_OLD`) |
| localStorage `copilot-player-ui` (`UI_OLD`, `migrateUi`) | `panelHidden, panelHeight, expandAll, notesHidden, view, lang` | `panelGizli, panelH, tumuAcik, notGizli, gorunum, dil`; read once and saved again with the new names |
| Output folder | `~/.copilot/replay/` | `~/.copilot/oynatici/` (old pages stay there; not read) |

The smoke test checks the options, the URL parameters and the migration.

## Testing

0. **Smoke test** (no dependencies, under a second): `node --test`. It processes the demo log end to end; compares the parser's output with the saved expected output (`examples/demo-expected.json`); checks the step fields, the model on LLM steps, that the context total matches the measured value, that `ORDER`/`LANES`/`MAP` in the template agree, that data and language files are embedded in the HTML, that keys and placeholders match across language files, that every key used exists, the formatter, and the old option and URL names. If `~/.copilot/session-state/*/events.jsonl` exists it processes the real logs too (no crash, no Turkish in English); otherwise that test is skipped. It doesn't check what the browser draws (map arrows, header overflow); step 3 is for that. It doesn't regenerate the demo log; if you run `make_demo_log.mjs`, the event ids (id, toolCallId…) are regenerated randomly, don't commit that change unless needed.
   - **Updating the expected output:** if you changed something in the parser or the demo log on purpose, `node copilot_log_player.mjs examples/demo-events.jsonl --json --pretty > examples/demo-expected.json`, then check with `git diff examples/demo-expected.json` that the difference is only where you expect it.
1. **Regenerate the demo log and build the player:**
   ```bash
   node examples/make_demo_log.mjs
   node copilot_log_player.mjs examples/demo-events.jsonl -o /tmp/demo.html
   ```
2. **If you refactored, compare the output:** the HTML built from the same log before and after the change must be byte-identical with `cmp`.
3. **Check in the browser:** no console errors; the ←/→, 1–5, A, H, T, F, G, N, L, ? keys (in the map view too); Tab to a row and Enter; at level 3 on an LLM call step the token/cache/cost sections; no header or page overflow at 1100, 1280 and 1440 px width, in presentation mode too (also after pressing `+` up to 2×); light and dark theme. A page with `iframe`s of different widths measures many sizes in one go.
   - Warning: going to an address where only the `#…` part changes doesn't reload the page. When testing a freshly built file, reload the page or add `?v=n` to the address.
4. **Try it with a real log too**, but **don't commit** its output.
5. If you changed the README images, take them only from the demo log (the prompts are English; the Turkish images keep the Turkish UI). Every image has two versions: `docs/<name>.png` (`#lang=tr`, `README.tr.md`) and `docs/<name>-en.png` (`#lang=en`, `README.md`); write `lang=` in the address, otherwise it is chosen by the headless browser's language. Screenshots: 1440×900 at 1.5× scale, `theme=light`, reduced motion on (Edge/Chrome `--force-prefers-reduced-motion`, otherwise the dot following the arrow is caught halfway): `baglam` `#example=3&level=4&step=8`, `akis` `#example=2&level=2&step=9&panel=0`, `hooks` `#example=2&level=5&step=9`, `harita` `#example=2&level=3&step=10&view=map&panel=0`. `docs/demo.gif` (English) and `docs/demo-tr.gif`: 1440×860 frames, `#example=2&level=3&step=1…12`, then in the map view 8–10; with ffmpeg at 1000 px, ≈1.7 s per frame. After taking the PNGs run `node docs/svg_wrap.mjs`: the README doesn't show the PNG but the SVG wrapping it (VS Code's plugin page draws a Markdown image at its real size and strips HTML `<img>`; an SVG with 100% width fits the area). Don't put images in a table in the README: these SVGs shrink in a table cell.

## Privacy and commit rules

- **Never commit real session logs or HTML built from them.** `.gitignore` keeps out `*.jsonl` and `*.html` files; the only exceptions are `examples/demo-events.jsonl` and `copilot_player_template.html`.
- Don't use real user, repo, company or path names in the demo data (use made-up values like `/home/demo/projects/todo-app`).
- The commit author must be `cnkbekir` with the GitHub noreply e-mail. No personal e-mail address may appear in any commit. In a new clone: `git config user.email 8302235+cnkbekir@users.noreply.github.com`. Before pushing, check with `git log --format='%an <%ae>'`.
- Commit messages in English (Turkish up to 0.3.0), one commit per feature.

## Adding a new event type

Every event type outside `KNOWN_EVENTS` (and `KNOWN_PREFIXES`) in `copilot_log_parser.js` is printed to the terminal as a **warning** during the build and listed in the prompt's last step (Level 5) in the "Events the player doesn't show" table. When you meet a new type:

1. Look at the event's structure in a real log; print the keys and types, not the content. If it's not worth showing (session management, telemetry), only add it to `KNOWN_EVENTS`.
2. Call `add(from, to, level, label, title, description, details, kind)` at the right place in `build()`; give the text with `M("key", {parameters})` and add the keys to every `locales/*.json` file. Pick its level by teaching order (hooks and the side model 5, skills and MCP 4, context detail 3).
3. If a new column is needed, add it to `LANES` and `ORDER` in the template; decide in `lane()` where it folds at lower levels, and give it a position in `MAP`.
4. Add the same event to `examples/make_demo_log.mjs`, regenerate the demo log, update the expected output and run the test.
