# Copilot CLI Log Player

**English** · [Türkçe](README.tr.md)

Turns a GitHub Copilot session log (`events.jsonl`) into a **step-by-step teaching page**. It shows how a request is really handled, with real data: developer → Copilot CLI (the harness) → LLM → tool → LLM again (the agent loop), the full list of messages sent to the model on every LLM call, the token breakdown, skills, MCP calls and hooks. The UI is in English and Turkish (button or `L` key).

![Stepping through a request: the agent loop as a sequence diagram, then as a map](docs/demo.gif)

![One LLM call: the flow on top, the tokens and messages sent to the model below](docs/baglam-en.svg)

*Level 4 · the LLM call right after a skill is loaded. Top: who sent what to whom. Bottom: the breakdown of the 22,394 tokens sent to the LLM in this call, and the messages themselves. Yellow ones were added in this call.*

![Agent loop: LLM call, tool_call, tool, result](docs/akis-en.svg)

*Level 2 · the agent loop (panel hidden).*

![Hooks, the side LLM and a tool's real output](docs/hooks-en.svg)

*Level 5 · hooks and the side model.*

<sub>All images come from an entirely made-up demo session: [`examples/demo-events.jsonl`](examples/demo-events.jsonl). Its prompts are in English.</sub>

## Why?

Diagrams that explain "how Copilot works" are usually illustrative. Yet Copilot already logs what happens in every session: how each prompt went to the LLM, which tool the model asked for, what the tool returned, how many tokens were spent… This tool turns that log into a walkthrough you can project in a class or a team session.

## Features

- **Flow on top, real text below.** Column headers stay put; at every step the bottom panel shows exactly what the log says.
- **The actual messages sent to the LLM.** For every LLM call, the list of messages sent to the model, in order; what was added in that call is highlighted.
- **Cache and credits.** For every call: how much of the input was read from the cache, the cost in AI credits and dollars, optionally its share of your monthly allowance, and premium requests per prompt. The prompt list shows each prompt's AI credits and the session's total; a step that comes back says how long it took (the LLM's reply, a tool's run).
- **Token breakdown.** How much of the input is the system prompt, tool definitions and conversation history; the sections of the system prompt (copilot-instructions.md, AGENTS.md, the skill list…).
- **5 levels, simple to advanced.** Changing the level keeps you on the same step; detail opens or closes.
- **Presentation mode.** Full screen, large text, light/dark theme, hideable bottom panel.
- **English and Turkish.** The page follows the browser language; switch with the TR/EN button or the `L` key. Log content (prompts, tool output) stays as it was written. All text lives in one JSON file per language (`locales/`), so adding a language means adding one file (see `AGENTS.md`).
- **No dependencies.** Node 18+ for the command line; installed as a plugin, not even that. The output is one HTML file that works offline.

## As a plugin: `/replay`

Installed as a Copilot plugin (the Copilot harness in VS Code, or Copilot CLI), typing `/replay` in the chat builds the player for that session and opens it in the browser. No Node needed: the skill's script (`replay.ps1` on Windows, `replay.sh` on macOS/Linux) only puts the files together; the log is parsed in the browser.

**Copilot CLI**

The repo is also a plugin marketplace (`.github/plugin/marketplace.json`). Add it once, then install the plugin from it:

```bash
copilot plugin marketplace add cnkbekir/copilot-cli-log-player
```

```bash
copilot plugin install copilot-log-player@copilot-log-player
```

Later, `copilot plugin update copilot-log-player` gets new versions. The direct form, `copilot plugin install cnkbekir/copilot-cli-log-player`, still works but Copilot CLI warns that direct installs are deprecated and only `plugin@marketplace` installs will be supported in the future.

**VS Code** (Copilot Chat)

- Command Palette → **Chat: Install Plugin from Source** → `https://github.com/cnkbekir/copilot-cli-log-player` (or the path of a local clone), or
- add this repo as a marketplace (Command Palette → **Chat: Manage Plugin Marketplaces** → `cnkbekir/copilot-cli-log-player`) and install **copilot-log-player** from the Extensions view, or
- paste this link into your browser's address bar (GitHub doesn't make `vscode://` links clickable):

  ```
  vscode://chat-plugin/install?source=cnkbekir%2Fcopilot-cli-log-player&plugin=copilot-log-player
  ```

| You type | What happens |
|---|---|
| `/replay` | The latest session (the current one; its last prompt is the `/replay` request itself) |
| `/replay 2,5` or `/replay 3-6` | Only these prompts |
| `/replay be13ddda` | The session whose ID starts like this |
| `/replay previous sessions` | Lists the last 10 sessions and asks which one you want |

In VS Code the command is listed with the plugin name, as `/copilot-log-player:replay`; typing `/rep` suggests it. Up to 0.1.1 the command was `/oynat`. The page is saved as `~/.copilot/replay/<session-id>.html` (up to 0.3.0 it was `~/.copilot/oynatici/`; pages made before stay there). `/replay` runs through one LLM call (the model runs the script), so it spends a few AI credits, and VS Code may ask you to approve the terminal command. You can also run the scripts directly: `sh skills/replay/replay.sh --help`.

## Install and use without the plugin

```bash
git clone https://github.com/cnkbekir/copilot-cli-log-player
cd copilot-cli-log-player
```

1. Run the examples you want to explain in Copilot CLI (each prompt in the same session becomes its own entry on the page).
2. Find the session's log; the newest is usually the most recently changed folder:

   ```bash
   ls -t ~/.copilot/session-state | head -3
   ```

3. Build the player and open it in a browser:

   ```bash
   node copilot_log_player.mjs ~/.copilot/session-state/<session-id>/events.jsonl -o training.html
   ```

   Optional title: `--title "Our team training"`.

**To try it right away** (no Copilot CLI needed):

```bash
node copilot_log_player.mjs examples/demo-events.jsonl -o demo.html
```

### Monthly credit allowance

If you pass your plan's monthly AI-credit allowance, costs are also shown as a share of it. According to the docs, Pro has 1,500 and Pro+ 7,000 credits; for Business and Enterprise it depends on the organization.

```bash
node copilot_log_player.mjs <events.jsonl> --monthly-credits 1500 -o training.html
```

### Long sessions

A session can hold dozens of prompts. All of them are in the page's prompt list (the button next to the title, which shows "Prompt 2 / 4" and the prompt's text); to keep only the ones you will use:

```bash
node copilot_log_player.mjs <events.jsonl> --list                  # list them with numbers
node copilot_log_player.mjs <events.jsonl> --prompts 2,5,9-11 -o training.html
```

Up to 0.3.0 the options had Turkish names (`--promptlar`, `--baslik`, `--aylik-kredi`, `--guzel`; for the scripts `--oturumlar`, `--acma`); they still work.

### Link to a specific step

Parameters added to the page address open an example, level and step directly (all optional):

```
training.html#example=3&level=4&step=8&panel=0&notes=0&theme=light&present=1&view=map&lang=en
```

`view` is `sequence` or `map`. `guide=1` opens the guide. Up to 0.3.0 these names were Turkish (`ornek`, `seviye`, `adim`, `aciklama`, `tema`, `sunum`, `gorunum` with `harita`/`sira`, `dil`); old links still work.

The address also follows the page: as you step, `example`, `level` and `step` in it are rewritten, so reloading stays on the same step and the address in the bar always points at what is on screen.

## Two views

- **Sequence diagram** (default): participants in columns, time flows top to bottom; all steps are visible at once.
- **Map:** participants sit still in a 2D layout (you on the left, the harness in the middle, the LLM on the right, tools below, hooks and the side model above). At each step only that step's arrow lights up; past arrows stay faint, upcoming ones are hidden. Because the same arrow lights up again and again, it is easier to see that the agent loop is a loop: the `×2`, `×3` badges next to faint arrows count how often that arrow was used. From Level 3 on, the LLM call label also shows the size of the context sent.

Switch with the `G` key or the button at the top; the selected step and the bottom panel stay the same.

![Map view: the third LLM call, ×2 badges on past arrows](docs/harita-en.svg)

## Levels

| Level | Columns shown | What it adds |
|---|---|---|
| 1 · Talking to the LLM | Developer, Harness, LLM | Request → LLM → reply. The system prompt shows as one line, "hidden system prompt". An attached image is shown, and a request stopped with Esc ends with "stopped". |
| 2 · Agent loop | + Tools | tool_call → tool → result → LLM again. Skill / VS Code / MCP tools and subagents also go in the "Tools" column. The last step lists the files the tools touched. |
| 3 · Context | (same) | Token bar, cache use, AI-credit cost, how long the LLM and each tool took, sections of the system prompt, text the CLI adds to the prompt, the model's reasoning summary, how auto mode chose the prompt's model (the log's reason and scores), why the cache started over (another model, a new system prompt) |
| 4 · Skill & MCP | + Skill, VS Code, MCP, Subagent | Loading SKILL.md, `tool_search_tool`, the MCP server (the box names the server called last; with several it becomes a stack with a count, and a click lists them with their tools), the subagent's own task and LLM calls |
| 5 · Hooks & more | + Hooks, Side LLM | Every hook (input/output), small models that run apart from the main model |

Tip: explain Level 1 with an example that uses no tools (e.g. "hello"); examples with tools make sense from Level 2 on.

The first time the page is opened in a browser, a short guide comes up by itself: it says how to move through the steps, lists what each level adds in the current example (columns and step counts, counted from the log) and lets you pick the language, the prompt, the level and the view. Each choice changes the page behind it at once; "Start" closes the guide. After that it opens with `?`. A page opened with parameters in its address doesn't show it.

## Keys

| Key | Action |
|---|---|
| `←` `→` / `Space` | Previous / next step |
| `Shift` + `←` `→` | Previous / next LLM call (to compare context quickly) |
| `Home` `End` | First / last step |
| `1` – `5` | Level |
| `P` / `Shift` + `P` | Next / previous prompt; the prompt button at the top opens the list of all of them |
| `/` | Search the session: steps, messages, tool output (the field at the top of the prompt list); the words are marked in the step that is opened |
| `G` | View: sequence diagram ↔ map |
| `F` | Presentation mode (full screen + large text) |
| `+` `−` | Text size in presentation mode |
| `T` | Theme: auto → light → dark |
| `L` | Language: English ↔ Turkish (cycles through every language in `locales/`) |
| `H` | Hide / show the bottom panel |
| `N` | Hide / show the explanation notes (numbers and tables stay) |
| `A` | Expand / collapse every message box and detail in the bottom panel (kept across steps) |
| `?` | Open the guide: what the page is, what each level shows in the current example, the two views, and this list of shortcuts (also the `?` button at the top) |

Click a row to go to that step; click a long text box in the bottom panel to open all of it.

## Where do the numbers come from?

| Value | Source |
|---|---|
| A call's total input/output tokens, tokens read from and written to the cache | Measured (`session.usage_record`) |
| Tokens of the tool definitions and number of tools | Measured (`toolTokenCount`, `availableToolCount`) |
| A call's cost, unit prices per token type | Measured (`copilotUsage.totalNanoAiu`, `tokenDetails`, in nanoAIU) |
| AI credits and dollars | Calculated: nanoAIU ÷ 10⁹ = AI credits ([Copilot SDK docs](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing)), 1 AI credit = $0.01 ([billing docs](https://docs.github.com/en/billing/concepts/product-billing/github-copilot-billing)). For the exact amount, compare with your usage page on GitHub. |
| The part of the conversation that isn't visible | Calculated: measured conversation total − estimate of the visible messages (mostly encrypted reasoning blocks) |
| Premium requests per prompt | Measured (difference of `session.usage_checkpoint`) |
| Tokens of the system prompt | Calculated: the non-tool input of the first LLM call |
| System prompt sections, tokens of single messages | **Estimate:** character count × characters-per-token ratio taken from the log |

The list of messages sent to the LLM is not a single event in the log; it is rebuilt by collecting, in order, the user messages, replies, tool results and skill contents before each call.

## ⚠️ Before you share

The generated HTML carries the **real content** of the log: tool output (e.g. `ls -la` → user name, file names), skill and MCP replies, the model's reasoning summary. The home directory path is replaced with `~`; everything else stays as it is. For the system prompt (copilot-instructions.md, AGENTS.md) only section names and sizes are shown, not the text. Check the content before sharing files made in a company setting.

**Likely secrets are masked.** API keys and tokens in well-known formats (GitHub, OpenAI, Anthropic, AWS, Google, Slack), JWTs, private key blocks and passwords inside URLs are written as `[REDACTED]`, both on the page and in the log that `/replay` embeds. Only these formats are recognized: a password in plain words, a customer name or an internal address is not. `--no-redact` (the Node generator and both scripts) keeps everything. **Images are not masked:** an image you attached, or one a tool opened, is in the page as it is.

**A page made with `/replay` carries more:** the log is embedded unparsed, as it is. What the page doesn't show (the full system prompt, encrypted reasoning blocks, home directory paths) is still inside the file. Sharing such a page means sharing the session log. For a page you will share, use the Node generator (`node copilot_log_player.mjs`).

## Limits

- The `events.jsonl` format is not documented by GitHub and may change between versions. Tested with Copilot CLI `1.0.114` and a `1.0.122` log written by VS Code; older versions may lack hook, skill and MCP events.
- Subagents (including background runs, errors, notifications and `read_agent`) were tested with a real log. Several tool calls in one reply, and tool calls refused for lack of permission (nobody to approve, or a deny rule), were tested with a real `1.0.128` log; approvals and refusals given by hand, plan mode, image attachments and a request stopped with Esc were tested with real `1.0.129` logs. Messages sent while the agent works, `!commands`, autopilot, `/after`, `/rewind`, `/fork`, a custom agent and background shell commands were tested with real `1.0.128` logs.
- The `/replay` scripts have been tested on macOS and Windows (`replay.ps1`, Windows PowerShell 5.1). On machines where IT enforces a PowerShell execution policy through Group Policy, the script may not run.

## Files

```
copilot_log_player.mjs        Builds the player (main entry point)
copilot_log_parser.js         The parser (runs in Node and the browser)
copilot_player_template.html  The player's HTML/CSS/JS template
locales/tr.json, en.json      All UI text, one file per language
plugin.json, skills/replay/   Copilot plugin: the /replay skill and its scripts
.github/plugin/               marketplace.json: this repo as a plugin marketplace
examples/make_demo_log.mjs    Generates the made-up demo log
examples/demo-events.jsonl    Demo log (README images come from it)
examples/demo-expected.json   Expected parser output for the demo log (the smoke test compares)
tests/smoke.test.mjs          Smoke test: node --test
tests/browser.test.mjs        Browser test (same command; needs an installed Edge or Chrome, skipped otherwise)
docs/                         README images and svg_wrap.mjs
```

## License

[MIT](LICENSE)
