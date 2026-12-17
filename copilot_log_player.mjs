#!/usr/bin/env node
// Builds the player HTML from a Copilot session log (events.jsonl).
//
// Usage:
//   node copilot_log_player.mjs <events.jsonl> -o player.html [--title "Training"] [--prompts 2,5] [--monthly-credits 3000]
//   node copilot_log_player.mjs <events.jsonl> --list
//   node copilot_log_player.mjs <events.jsonl> --json [--pretty]   (prints only the data; for tests)
//
// Likely secrets in the log (API keys, tokens, private keys, passwords in URLs) are written as [REDACTED]; --no-redact keeps them.
// No dependencies. The HTML embeds the data and the language files (locales/*.json), not the raw log; it needs no internet.
// The Turkish option names of version 0.3 and earlier (--baslik, --promptlar, --aylik-kredi, --guzel) still work.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const P = createRequire(import.meta.url)("./copilot_log_parser.js");

// Older Turkish option names → the English ones
const ALIASES = { "--baslik": "--title", "--promptlar": "--prompts", "--aylik-kredi": "--monthly-credits", "--guzel": "--pretty" };

function parseArgs(argv) {
  const a = { out: "copilot-replay.html" };
  for (let i = 0; i < argv.length; i++) {
    const x = ALIASES[argv[i]] ?? argv[i];
    if (x === "-o" || x === "--out") a.out = argv[++i];
    else if (x === "--title") a.title = argv[++i];
    else if (x === "--prompts") a.prompts = argv[++i];
    else if (x === "--monthly-credits") a.monthlyCredits = parseFloat(argv[++i]);
    else if (x === "--list") a.list = true;
    else if (x === "--json") a.json = true;
    else if (x === "--pretty") a.pretty = true;
    else if (x === "--no-redact") a.noRedact = true;
    else if (x === "-h" || x === "--help") a.help = true;
    else if (!a.events) a.events = x;
    else throw new Error(`Unknown argument: ${x}`);
  }
  return a;
}

const a = parseArgs(process.argv.slice(2));
if (a.help || !a.events) {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 11).map((s) => s.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(a.events ? 0 : 2);
}
const events = P.read(readFileSync(a.events, "utf8"), { redact: !a.noRedact });
if (events.redacted && !a.json) {
  console.error(`note: ${events.redacted} likely secret(s) in the log (keys, tokens) were replaced with [REDACTED]; --no-redact keeps them.`);
}
if (a.list) {
  console.log(P.list(events).join("\n"));
  process.exit(0);
}
// Which client ran the harness (Copilot CLI, VS Code…) is written only in workspace.yaml next to the log
const ws = join(dirname(a.events), "workspace.yaml");
const client = existsSync(ws) ? /^client_name:[ \t]*"?([^"\r\n]*)"?[ \t]*$/m.exec(readFileSync(ws, "utf8"))?.[1] : null;
const data = P.build(events, a.monthlyCredits ?? null, { home: homedir(), client });
if (a.json) {
  writeFileSync(1, a.pretty ? JSON.stringify(data, null, 1) + "\n" : JSON.stringify(data));
  process.exit(0);
}
for (const [pn, t, n] of data.warnings) {
  console.error(`warning: prompt ${pn}: event '${t}' (${n}×) is unknown to the player and was not shown; it is listed in the last step at level 5.`);
}
delete data.warnings;
if (a.prompts) {
  data.prompts = P.selectPrompts(data.prompts, a.prompts);
  if (!data.prompts.length) {
    console.error("No prompts with those numbers; see the numbers with --list.");
    process.exit(1);
  }
}
// Without a title option the title comes from the language file (title.default)
data.title = a.title ?? { k: "title.default" };
// In the embedded JSON "<" is written \u003c: the value doesn't change, but a "</script>" or "<!--" in the log can't break the page
const embed = (x) => JSON.stringify(x).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const langs = {};
for (const f of readdirSync(join(ROOT, "locales")).filter((f) => f.endsWith(".json")).sort()) {
  langs[f.slice(0, -5)] = JSON.parse(readFileSync(join(ROOT, "locales", f), "utf8"));
}
const tpl = readFileSync(join(ROOT, "copilot_player_template.html"), "utf8");
const html = tpl.replace("/*__DATA__*/null", () => embed(data)).replace(/^\/\/__LANGS__$/m, () => embed(langs));
writeFileSync(a.out, html, "utf8");
const n = data.prompts.reduce((t, p) => t + p.steps.length, 0);
console.log(`${a.out} · ${data.prompts.length} prompts, ${n} steps`);
