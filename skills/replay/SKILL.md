---
name: replay
description: 'Builds a step-by-step teaching player from a Copilot session log (events.jsonl) and opens it in the browser. Use it when the user types /replay, or asks to "replay this session", "show the session log", "open the player for this session" (in Turkish "oturumu oynat", "/oynat", "logu göster").'
---

# Session player

This skill turns the Copilot session log into a single-file HTML page that walks through the session step by step, and opens it in the default browser. A script in this skill's folder does the work; you only run the script.

Reply in the user's language (English or Turkish, whichever they wrote in). The page itself picks its language from the browser and has a TR/EN button.

## What to do

1. Run **one** command for the operating system. `<folder>` is this skill's folder (shown on the "Base directory for this skill" line).
   - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File "<folder>\replay.ps1" <arguments>`
   - macOS / Linux: `sh "<folder>/replay.sh" <arguments>`
2. The arguments come from what the user typed after `/replay`; none is required:
   - no argument: the latest session (that is, the current one; its last prompt is this `/replay` request itself)
   - `2,5` or `3-6`: only these prompt numbers
   - a session ID or the start of one (`be13ddda`): that session
   - a path to an `events.jsonl` file: that file
   - `--sessions`: lists the last 10 sessions (ID, date, chat name). If the user says "previous session" or "which sessions are there", run this first, show the list, and ask which one they want.
3. The script prints the path of the HTML file it wrote and opens the page in the browser. Tell the user only that path and this short note: use ←/→ to step through, keys 1–5 change the level, L switches the language.

## What not to do

- **Do not read or summarize** the generated HTML or `events.jsonl`. They are large and would fill the context for nothing; the user will see the page in the browser.
- Do not change the script, copy it elsewhere, or process anything separately with Python or Node.
- If the script fails, show its error message to the user as is; don't try to fix it yourself.

## Privacy note

The page contains the whole session log (prompts, file contents, command output). If the user wants to share the page with someone, remind them of this. API keys and tokens in well-known formats are written as `[REDACTED]` (`--no-redact` keeps them); nothing else is masked.
