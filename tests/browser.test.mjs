// Browser test: opens the demo page in a headless Chromium and steps through every prompt, level, step, view
// and language, looking for what the smoke test can't see: script errors, a page wider than the window, and
// values written without being turned into text ("[object Object]", "undefined", "NaN").
//
// Run (from the repo root):  node --test
//
// No dependencies: it needs a Chromium-based browser that is already installed (Edge or Chrome), and is
// skipped without one. Set BROWSER to its path if it isn't found. It takes a few seconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BROWSER = process.env.BROWSER || [
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/microsoft-edge",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));

// Runs inside the page (it is written into the harness as text, so it can't use anything from this file)
function sweep(win, langs) {
  const d = win.document, errors = [], issues = [], seen = new Set();
  win.addEventListener("error", (e) => errors.push(String(e.message)));
  win.console.error = (...a) => errors.push(a.join(" "));
  const key = (k) => d.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true }));
  const counter = () => d.getElementById("counter").textContent;
  const prompts = +(/\/ (\d+)/.exec(d.getElementById("l-example").textContent) || [0, 1])[1];
  const note = (what, where) => { if (!seen.has(what)) { seen.add(what); issues.push(`${what} (${where})`); } };
  let states = 0;
  for (const lang of langs) {
    if (d.documentElement.lang !== lang) key("l");
    for (const view of ["sequence", "map"]) {
      if ((view === "map") !== d.documentElement.classList.contains("map")) key("g");
      for (let p = 0; p < prompts; p++) {
        for (let level = 1; level <= 5; level++) {
          key(String(level)); key("Home");
          for (let guard = 0; guard < 1000; guard++) {
            states++;
            const c = counter(), where = `${lang}, ${view}, prompt ${p + 1}, level ${level}, ${c}`;
            if (d.documentElement.scrollWidth > win.innerWidth + 1) note("the page is wider than the window", where);
            // What the page itself writes: the diagram, the header and the panel's headings (not the log's own text)
            const text = [d.getElementById("flow"), d.querySelector("header"), ...d.querySelectorAll("#panel h2, #panel .desc, #panel summary")]
              .map((x) => (x ? x.innerText : "")).join("\n");
            for (const bad of ["[object Object]", "undefined", "NaN"]) {
              const i = text.indexOf(bad);
              if (i >= 0) note(`"${bad}" on the page: …${text.slice(Math.max(0, i - 40), i + 30).replace(/\s+/g, " ")}…`, where);
            }
            for (const b of d.querySelectorAll("button, [role=button]")) {
              if (!(b.getAttribute("aria-label") || b.textContent || b.title || "").trim()) note(`a button without a name: ${b.outerHTML.slice(0, 80)}`, where);
            }
            key("ArrowRight");
            if (counter() === c) break;
          }
        }
        if (prompts > 1) key("p");
      }
    }
  }
  return { states, prompts, errors: errors.slice(0, 10), issues: issues.slice(0, 20) };
}

// Runs inside the page too: the dialogs (guide, prompt list, search, MCP servers), which the sweep never opens
function dialogs(win) {
  const d = win.document, $ = (id) => d.getElementById(id), out = {};
  const key = (k) => d.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true }));
  const counter = () => $("counter").textContent;
  // Guide: opens with ?, a level and a view pick leave it open and change the page, the language buttons too
  key("?");
  out.guideOpens = $("help").open;
  d.querySelectorAll("#guide-levels .glvl")[1].click();
  out.guideLevel = $("help").open && d.querySelectorAll("#guide-levels .glvl")[1].getAttribute("aria-current") === "true";
  const before = d.documentElement.classList.contains("map");
  d.querySelector("#guide-views .gview[aria-pressed=false]").click();
  out.guideView = $("help").open && d.documentElement.classList.contains("map") !== before;
  d.querySelector("#guide-views .gview[aria-pressed=false]").click();
  const other = d.querySelector("#guide-langs [aria-pressed=false]"), lang = d.documentElement.lang;
  other.click();
  out.guideLang = $("help").open && d.documentElement.lang !== lang;
  d.querySelector("#guide-langs [aria-pressed=false]").click();
  const c = counter(); key("ArrowRight");
  out.guideHoldsKeys = counter() === c;
  $("guide-start").click();
  out.guideCloses = !$("help").open;
  // Prompt list: one row per prompt, a click opens that prompt
  $("prompt-btn").click();
  const rows = d.querySelectorAll("#prompts-list .gprompt");
  out.promptRows = rows.length;
  rows[2].click();
  out.promptPicked = !$("prompts").open && /^Prompt 3 /.test($("l-example").textContent);
  // Search: "/" opens the list with the field, a hit opens its step and marks the word
  key("/");
  $("find").value = "ConfirmDialog"; $("find").dispatchEvent(new win.Event("input", { bubbles: true }));
  out.findHits = d.querySelectorAll("#prompts-list .gfind").length;
  d.querySelector("#prompts-list .gfind").click();
  out.findMarks = !$("prompts").open && d.querySelectorAll("#panel mark.found").length > 0;
  // MCP servers: at the end of prompt 3 the column is a stack of two, and its list names both
  key("4"); key("End");
  if (d.documentElement.classList.contains("map")) key("g");
  const lane = d.querySelector("#lanes button.lane");
  out.mcpStack = !!lane && lane.classList.contains("stack") && lane.querySelector(".cnt").textContent === "2" && lane.querySelector("small").textContent === "issues";
  lane.click();
  out.mcpList = [...d.querySelectorAll("#servers-list .gserver b")].map((x) => x.textContent).join(",");
  $("servers-close").click();
  key("g");
  const box = d.querySelector(".hnode.pick");
  box.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
  out.mcpMap = $("servers").open && box.querySelector(".sub").textContent === "issues";
  $("servers-close").click(); key("g");
  return out;
}

test("the demo page in a browser: every prompt, level, step, view and language; the dialogs", { skip: !BROWSER && "no Chromium-based browser (set BROWSER)" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "player-browser-"));
  try {
    const build = spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), join(ROOT, "examples", "demo-events.jsonl"), "-o", join(dir, "demo.html")], { encoding: "utf8" });
    assert.equal(build.status, 0, build.stderr);
    // The plugin's page: the raw log is embedded and parsed in the browser (replay.sh; not on Windows)
    let plugin = false;
    if (process.platform !== "win32") {
      mkdirSync(join(dir, "home", "session-state"), { recursive: true });
      const r = spawnSync("sh", [join(ROOT, "skills", "replay", "replay.sh"), join(ROOT, "examples", "demo-events.jsonl"), "--no-open"],
        { encoding: "utf8", env: { ...process.env, COPILOT_HOME: join(dir, "home") } });
      assert.equal(r.status, 0, r.stderr);
      copyFileSync(r.stdout.trim(), join(dir, "plugin.html"));
      plugin = true;
    }
    writeFileSync(join(dir, "harness.html"), `<!doctype html><meta charset="utf-8"><title>harness</title>
<pre id="out"></pre>
<script>
${sweep}
${dialogs}
// A projector-sized window, presentation mode on a small laptop (the header must still fit), and a phone
const SIZES = [["demo", 1280, 800, ""], ["demo", 1100, 700, "&present=1"], ["demo", 390, 800, ""]${plugin ? ', ["plugin", 1280, 800, ""]' : ""}];
const all = { states: 0, errors: [], issues: [], prompts: 0 };
(async () => {
  for (const [page, w, h, extra] of SIZES) {
    const f = document.createElement("iframe");
    f.style.cssText = "border:0;width:" + w + "px;height:" + h + "px";
    f.src = page + ".html#level=5&lang=en" + extra;
    document.body.append(f);
    await new Promise((r) => { f.onload = r; });
    let r; try { r = sweep(f.contentWindow, ["en", "tr"]); } catch (e) { r = { crashed: String(e && e.stack || e) }; }
    if (r.crashed) { all.crashed = r.crashed; break; }
    if (!all.dialogs) { try { all.dialogs = dialogs(f.contentWindow); } catch (e) { all.crashed = "dialogs: " + String(e && e.stack || e); break; } }
    all.states += r.states; all.prompts = r.prompts;
    all.errors.push(...r.errors.map((x) => page + ", " + w + " px: " + x)); all.issues.push(...r.issues.map((x) => page + ", " + w + " px: " + x));
    f.remove();
  }
  document.getElementById("out").textContent = "RESULT" + JSON.stringify(all) + "END";
})();
</script>`);
    const run = spawnSync(BROWSER, ["--headless=new", "--disable-gpu", "--no-first-run", "--allow-file-access-from-files", "--force-prefers-reduced-motion",
      `--user-data-dir=${join(dir, "profile")}`, "--window-size=1400,900", "--virtual-time-budget=60000", "--dump-dom",
      pathToFileURL(join(dir, "harness.html")).href], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
    const m = /RESULT(\{.*?\})END/s.exec(run.stdout || "");
    assert.ok(m, `the browser printed no result (status ${run.status})\n${(run.stderr || "").slice(0, 500)}`);
    const r = JSON.parse(m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
    assert.equal(r.crashed, undefined, r.crashed);
    assert.deepEqual(r.errors, [], "script errors");
    assert.deepEqual(r.issues, [], "problems on the page");
    assert.equal(r.prompts, 5);
    assert.deepEqual(r.dialogs, { guideOpens: true, guideLevel: true, guideView: true, guideLang: true, guideHoldsKeys: true, guideCloses: true,
      promptRows: 5, promptPicked: true, findHits: r.dialogs.findHits, findMarks: true, mcpStack: true, mcpList: "issues,ui-docs", mcpMap: true });
    assert.ok(r.dialogs.findHits > 0);
    assert.ok(r.states > (plugin ? 5000 : 3000), `only ${r.states} states were visited`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
