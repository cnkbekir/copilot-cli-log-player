// Smoke test: is the demo log processed end to end, and is the data in the shape the player expects?
//
// Run (from the repo root):  node --test
//
// No dependencies. Reads the demo log (examples/demo-events.jsonl) but does not regenerate it.
// It doesn't check what the browser draws (map arrows, header overflow); for that see the
// browser steps in AGENTS.md.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const P = createRequire(import.meta.url)("../copilot_log_parser.js");
const DEMO = join(ROOT, "examples", "demo-events.jsonl");
const EXPECTED = join(ROOT, "examples", "demo-expected.json");
const TEMPLATE = join(ROOT, "copilot_player_template.html");
const PARSER = join(ROOT, "copilot_log_parser.js");
const LANG_DIR = join(ROOT, "locales");
const KINDS = new Set(["llm", "donus", "arac", "hook", "ana", "normal"]);
const MARKERS = ["//__PARSER__", "//__EVENTS__", "//__SETTINGS__", "//__LANGS__"];

const read = (path) => readFileSync(path, "utf8");
const LANGS = Object.fromEntries(readdirSync(LANG_DIR).filter((f) => f.endsWith(".json")).sort()
  .map((f) => [f.slice(0, -5), JSON.parse(read(join(LANG_DIR, f)))]));
/** The template's formatter (<script id="format">), run in Node */
function formatter() {
  const ctx = vm.createContext({ Intl });
  vm.runInContext(/<script id="format">\n([\s\S]*?)<\/script>/.exec(read(TEMPLATE))[1], ctx);
  return ctx.CopilotFormat;
}
const isMessage = (x) => x !== null && typeof x === "object" && !Array.isArray(x) && typeof x.k === "string";
/** Every message object in the data (those inside parameters too) */
function messages(data) {
  const out = [];
  (function walk(x) {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x === null || typeof x !== "object") return;
    if (isMessage(x)) out.push(x);
    Object.values(x).forEach(walk);
  })(data);
  return out;
}
/** A language file's leaf keys: "a.b.c" → text */
function leaves(o, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string") out.set(prefix + k, v);
    else leaves(v, prefix + k + ".", out);
  }
  return out;
}
const near = (a, b, delta, msg) => assert.ok(Math.abs(a - b) <= delta, `${msg ?? ""} ${a} ≉ ${b} (±${delta})`);
const buildData = () => JSON.parse(JSON.stringify(P.build(P.read(read(DEMO)), null, { home: homedir() })));
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), "replay-test-")); return [d, () => rmSync(d, { recursive: true, force: true })]; };

/** The template's ORDER list and the keys of its LANES / MAP tables. */
function templateColumns(t = read(TEMPLATE)) {
  const order = [.../"(\w+)"/g[Symbol.matchAll](/const ORDER = \[(.*?)\];/.exec(t)[1])].map((m) => m[1]);
  const keys = (name) => {
    const body = new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(t)[1];
    // A key comes at the start of a line or after a comma; fields like name:[…] inside LANES don't count
    const flat = body.replace(/\{[^{}]*\}/g, "{}");
    return new Set([...flat.matchAll(/(?:^|,)\s*(\w+):\s*[[{]/gm)].map((m) => m[1]));
  };
  return [order, keys("LANES"), keys("MAP")];
}

describe("Demo data", () => {
  const data = buildData();
  const steps = data.promptlar.flatMap((p) => p.adimlar);
  const contexts = steps.flatMap((s) => s.detay.filter((b) => b.tur === "baglam").map((b) => [s, b]));

  test("same as the stored expected output", () => {
    // If you changed the parser on purpose: node copilot_log_player.mjs examples/demo-events.jsonl --json --guzel > examples/demo-expected.json
    assert.deepEqual(data, JSON.parse(read(EXPECTED)));
  });

  test("number of prompts and warnings", () => {
    assert.equal(data.promptlar.length, 4);
    assert.deepEqual(data.uyarilar, [], "the demo log should have no unknown events");
  });

  test("step fields", () => {
    const [order] = templateColumns();
    for (const s of steps) {
      assert.ok(order.includes(s.from), s.etiket);
      assert.ok(order.includes(s.to), s.etiket);
      assert.ok(s.seviye >= 1 && s.seviye <= 5, s.etiket);
      assert.ok(KINDS.has(s.tur), s.etiket);
      assert.ok(isMessage(s.etiket) || (typeof s.etiket === "string" && s.etiket.trim()), "the label should be a message object or non-empty text");
      assert.ok(!("_k" in s), "the sort key must not leak into the data");
    }
  });

  test("every prompt ends with the reply", () => {
    for (const p of data.promptlar) {
      const last = p.adimlar.at(-1);
      assert.deepEqual([last.from, last.to, last.etiket], ["cli", "user", { k: "final.label" }], p.no);
    }
  });

  test("model on LLM steps", () => {
    for (const s of steps) {
      if (s.to === "llm" || s.to === "side" || s.from === "llm") assert.ok(s.model, `every step to or from the LLM should carry the model: ${s.etiket}`);
    }
  });

  test("context total matches the measured one", () => {
    // The token total of the messages (the invisible part included) should equal the measured conversation tokens
    for (const [s, b] of contexts) {
      assert.equal(b.sistem + b.araclar + b.gecmis, b.toplam, s.etiket);
      near(b.ogeler.reduce((t, o) => t + o.token, 0), b.gecmis, b.ogeler.length, s.etiket);
    }
  });

  test("context window limit", () => {
    // Every call carries maxPromptTokens from the log; the main model and the subagent have separate limits
    assert.ok(contexts.length);
    for (const [, b] of contexts) assert.ok(b.sinir && b.toplam <= b.sinir);
    assert.ok(new Set(contexts.map(([, b]) => b.sinir)).size > 1, "the subagent's limit should differ from the main model's");
  });

  test("tool list", () => {
    // session.tool_baseline is attached only to the main agent's calls; in the demo the ui-docs tools are deferred
    const isSub = (s) => s.etiket.k.startsWith("subagent.");
    const main = contexts.filter(([s]) => !isSub(s)).map(([, b]) => b);
    assert.ok(main.length && main.every((b) => b.tool_listesi));
    assert.ok(!contexts.some(([s, b]) => isSub(s) && b.tool_listesi));
    const tl = main[0].tool_listesi;
    assert.ok(tl.yuklu.includes("tool_search_tool"));
    assert.ok(tl.ertelenen.includes("ui-docs-search-components"));
    assert.equal(tl.yuklu.length, main[0].arac_sayisi, "the number of tools in the context should equal availableToolCount");
  });

  test("skill list by source", () => {
    // With <location>, the skill list is split by source; the rows add up to the block's length
    const sk = (name, loc = "") => `<skill>\n<name>${name}</name>\n<description>d</description>\n${loc}</skill>`;
    const block = "<available_skills>\n" + [sk("a", "<location>project</location>\n"), sk("b", "<location>plugin</location>\n"),
      sk("c", "<location>project</location>\n")].join("\n") + "\n</available_skills>";
    const g = P.skillGroups(block);
    const group = (loc, n) => ({ k: "system.skillListGroup", p: { location: { k: "system.location." + loc }, n } });
    assert.deepEqual(g.map(([name]) => name), [group("project", 2), group("plugin", 1)]);
    assert.equal(g.reduce((t, [, c]) => t + c, 0), block.length);
    const old = "<available_skills>\n" + sk("a") + "\n</available_skills>";
    assert.deepEqual(P.skillGroups(old), [[{ k: "system.skillList", p: { n: 1 } }, old.length]]);
    const names = contexts[0][1].sistem_bolumleri.map((x) => x.ad);
    assert.ok(names.some((x) => JSON.stringify(x) === JSON.stringify(group("project", 4))));
    assert.ok(names.some((x) => JSON.stringify(x) === JSON.stringify(group("plugin", 1))));
  });

  test("cost rows match the total", () => {
    // The amounts of the token type rows should equal totalNanoAiu from the log (allowing for rounding to whole numbers)
    const costs = contexts.map(([, b]) => b).filter((b) => b.kredi);
    assert.ok(costs.length);
    for (const b of costs) near(b.kredi.satirlar.reduce((t, r) => t + r.tutar, 0), b.kredi.toplam, b.kredi.satirlar.length);
    // The demo also has a model with free cache writes (the subagent): the template explains it separately
    const free = costs.filter((b) => b.kredi.satirlar.some((r) => r.tip === "cache_write" && r.birim === 0));
    assert.ok(free.length, "no call with a free cache write");
    assert.ok(free.some((b) => b.onbellek > 0), "the next call of the free-write model should read from the cache");
  });
});

describe("Template", () => {
  test("every column has a name and a map position", () => {
    const [order, lanes, map] = templateColumns();
    assert.deepEqual(new Set(order), lanes, "ORDER and LANES should have the same columns");
    assert.deepEqual(new Set(order), map, "when you add a column, give it a position in MAP too");
  });

  test("end-to-end HTML", () => {
    const [d, done] = tempDir();
    try {
      const out = join(d, "demo.html");
      const r = spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), DEMO, "-o", out], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      const html = read(out);
      assert.ok(!html.includes("/*__DATA__*/null"), "the data should be embedded in the template");
      const m = /const DATA = (\{.*?\}) \|\| dataFromEvents\(\);\n/s.exec(html);
      assert.ok(m);
      assert.equal(JSON.parse(m[1]).promptlar.length, 4);
      const dl = /<script type="application\/json" id="langs">\n(.*)\n<\/script>/.exec(html);
      assert.ok(dl, "the language files should be embedded");
      assert.deepEqual(JSON.parse(dl[1]), LANGS);
      for (const block of [m[1], dl[1]]) assert.ok(!/<\/script|<!--/i.test(block), "an embedded block must not contain a script end or an HTML comment");
    } finally {
      done();
    }
  });

  test("--list numbers the prompts", () => {
    const r = spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), DEMO, "--list"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim().split("\n").length, 4);
  });
});

describe("Plugin path (JS parser + template + raw log)", () => {
  test("the parser can be embedded in HTML", () => {
    const js = read(PARSER);
    assert.ok(!js.toLowerCase().includes("</script"));
    assert.ok(!js.includes("<!--"));
    assert.ok(!/[\u2028\u2029]/.test(js), "line separator characters should be written as escapes");
  });

  test("the markers in the template are single lines", () => {
    const lines = read(TEMPLATE).split(/\r?\n/);
    for (const marker of MARKERS) {
      assert.equal(lines.filter((s) => s === marker).length, 1, marker);
    }
  });

  test("the skill header is valid YAML", () => {
    // An unquoted value containing ": " or " #" breaks the YAML; VS Code can't load the skill (stuck on the spinner).
    const text = read(join(ROOT, "skills", "replay", "SKILL.md"));
    const head = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(head, "SKILL.md should start with a --- header");
    const fields = {};
    for (const line of head[1].split("\n")) {
      const i = line.indexOf(": ");
      const key = i < 0 ? line : line.slice(0, i), value = i < 0 ? "" : line.slice(i + 2);
      assert.ok(i >= 0 && /^[a-z-]+$/.test(key), line);
      if (value[0] === "'" || value[0] === '"') {
        assert.equal(value.at(-1), value[0], `${key}: unclosed quote`);
        if (value[0] === "'") assert.ok(!value.slice(1, -1).replaceAll("''", "").includes("'"), `${key}: write a single quote as ''`);
      } else {
        assert.ok(!/: | #|^[[\]{}&*!|>%@`,?-]/.test(value), `${key}: put the value in quotes`);
      }
      fields[key] = value;
    }
    assert.deepEqual(new Set(Object.keys(fields)), new Set(["name", "description"]));
  });

  const SH = ["/bin/sh", "/usr/bin/sh"].find(existsSync);
  test("replay.sh", { skip: !SH && "no sh" }, () => {
    const [d, done] = tempDir();
    try {
      mkdirSync(join(d, "session-state"));
      const r = spawnSync(SH, [join(ROOT, "skills", "replay", "replay.sh"), DEMO, "2,4", "--acma"],
        { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
      assert.equal(r.status, 0, r.stderr);
      const out = r.stdout.trim();
      assert.equal(out, join(d, "oynatici", "demo-events.html"));
      const html = read(out);
      for (const marker of MARKERS) assert.ok(!html.includes("\n" + marker + "\n"));
      const block = /<script type="application\/x-ndjson" id="events">\n([\s\S]*?)<\/script>/.exec(html)[1];
      assert.ok(!block.includes("<"), "a < in the log should be escaped");
      const lines = (s) => s.split("\n").filter((x) => x.trim()).map((x) => JSON.parse(x));
      assert.deepEqual(lines(block), lines(read(DEMO)), "the log should be embedded unchanged");
      const cfg = JSON.parse(/id="settings">\n([\s\S]*?)\n<\/script>/.exec(html)[1]);
      assert.equal(cfg.prompts, "2,4");
      const langs = /id="langs">\n([\s\S]*?)<\/script>/.exec(html)[1];
      assert.ok(!langs.includes("<"), "a < in the language files should be escaped");
      assert.deepEqual(JSON.parse(langs), LANGS, "the language files should be embedded unchanged");
    } finally {
      done();
    }
  });
});

describe("Language files (locales/*.json) and the formatter", () => {
  const F0 = formatter();
  const F = F0.create(LANGS);
  const NAMES = Object.keys(LANGS);
  const data = buildData();
  const leaf = Object.fromEntries(NAMES.map((d) => [d, leaves(LANGS[d])]));
  // Turkish that must not be left in the text the parser writes (plain text from the log is replaced with "X" first)
  const TURKISH = /[çğıöşüÇĞİÖŞÜ]|\b(bitti|hata|kez|sn|ve|bir|Bu|yok|tane|kadar|kredi|dakika|satır|karakter)\b/;
  const messageOnly = (m) => JSON.parse(JSON.stringify(m), (k, v) => (typeof v === "string" && k !== "k" ? "X" : v));

  test("at least Turkish and English exist", () => {
    assert.ok(NAMES.includes("tr") && NAMES.includes("en"));
    for (const d of NAMES) for (const k of ["lang.name", "lang.short", "lang.intl", "lang.switchTo", "lang.current"]) assert.ok(leaf[d].has(k), `${d}: ${k}`);
  });

  test("the languages use the same keys and the same parameters", () => {
    const en = leaf.en;
    for (const d of NAMES) {
      assert.deepEqual([...leaf[d].keys()].sort(), [...en.keys()].sort(), `${d}.json should have the same keys as en.json`);
      for (const [k, m] of leaf[d]) {
        assert.deepEqual([...F0.params(m)].sort(), [...F0.params(en.get(k))].sort(), `${d}: ${k} parameters`);
      }
    }
  });

  test("every key in the demo data exists in every language", () => {
    const missing = new Set();
    for (const m of messages(data)) for (const d of NAMES) if (!leaf[d].has(m.k)) missing.add(`${d}: ${m.k}`);
    assert.deepEqual([...missing], []);
  });

  test("the keys the template uses exist in every language", () => {
    const t = read(TEMPLATE);
    const keys = new Set([...t.matchAll(/\bt\(\s*"([\w.]+)"/g), ...t.matchAll(/\bk:\s*"([\w.]+)"/g), ...t.matchAll(/FORMAT\.t\(\w+,\s*"([\w.]+)"/g)].map((m) => m[1]));
    for (const m of t.matchAll(/\bt\(\w+ \? "([\w.]+)" : "([\w.]+)"/g)) { keys.add(m[1]); keys.add(m[2]); }
    for (const m of t.matchAll(/\bt\(\w+(?:\.\w+)*(?:===?"\w+")? ?\? ?"([\w.]+)" ?: ?"([\w.]+)"/g)) { keys.add(m[1]); keys.add(m[2]); }
    const [order] = templateColumns(t);
    for (const id of order) keys.add(`lane.${id}.name`);
    for (const id of order.filter((x) => x !== "llm")) keys.add(`lane.${id}.sub`);
    for (let n = 1; n <= 5; n++) keys.add(`level.${n}`);
    for (const x of ["auto", "light", "dark"]) keys.add(`theme.${x}`);
    for (const x of ["system", "user", "assistant", "tool", "skill", "gizli"]) keys.add(`role.${x}`);
    assert.ok(keys.size > 80, `only ${keys.size} keys read from the template`);
    const missing = [...keys].flatMap((k) => NAMES.filter((d) => !leaf[d].has(k)).map((d) => `${d}: ${k}`));
    assert.deepEqual(missing, []);
  });

  test("every message parses and can be written in every language", () => {
    for (const d of NAMES) for (const [k, m] of leaf[d]) assert.doesNotThrow(() => F0.parse(m), `${d}: ${k}`);
    for (const m of messages(data)) {
      for (const d of NAMES) {
        const s = F.value(d, m);
        assert.ok(!/[{}]/.test(F.value(d, messageOnly(m))), `${d}: ${m.k} → ${s.slice(0, 120)}`);
      }
    }
  });

  test("no Turkish left in English", () => {
    const left = new Set();
    for (const m of messages(data)) {
      const s = F.value("en", messageOnly(m));
      if (TURKISH.test(s)) left.add(s.slice(0, 160));
    }
    for (const [k, m] of leaf.en) if (k !== "lang.switchTo" && /[çğıöşüÇĞİÖŞÜ]/.test(m)) left.add(`${k}: ${m}`);
    assert.deepEqual([...left], []);
  });

  test("formatter: plural, select, number styles", () => {
    const t = (d, k, p) => F.t(d, k, p);
    assert.equal(t("en", "final.summary", { llm: 1, sub: 0, tool: 2 }), "This request made 1 LLM call and 2 tool calls.");
    assert.equal(t("tr", "final.summary", { llm: 3, sub: 2, tool: 0 }), "Bu istek için 3 LLM çağrısı (subagent'larda 2 tane daha) yapıldı.");
    assert.equal(t("tr", "cost.prompt.totalValue", { credits: 0.0781, usd: 0.000781, sub: true }), "0,078 AI kredisi (≈ 0,00078 $) · subagent dahil");
    assert.equal(t("en", "cost.prompt.totalValue", { credits: 1234.5, usd: 12.3456, sub: false }), "1,234.500 AI credits (≈ $12.35)");
    assert.equal(t("tr", "subagent.done.seconds", { s: 6.25 }), "6,2 sn", "half rounds to even");
    assert.equal(t("en", "cost.prompt.monthlyValue", { percent: 0.84, allowance: 3000 }), "0.840% (of a 3,000-credit monthly allowance)");
    assert.equal(t("tr", "cost.prompt.premiumValue", { n: "1.0" }), "1,0 (LLM çağrısı başına değil, prompt başına sayılır)", "a number as written in the log");
    assert.equal(F.value("en", { k: "content.moreLines", p: { text: "a", n: 1 } }), "a (+1 line)");
    assert.equal(F.value("en", "x <geçici dosya> y"), "x <temp file> y");
    assert.equal(F.value("tr", [{ k: "common.integer", p: { n: 1234 } }, "b"]), "1.234 · b");
    assert.equal(F.t("en", "no.such.key"), "no.such.key");
  });

  test("the formatter can be embedded in HTML", () => {
    const block = /<script id="format">\n([\s\S]*?)<\/script>/.exec(read(TEMPLATE))[1];
    assert.ok(!block.includes("<!--"));
  });

  // Real session logs (if any): the parser must not crash and no Turkish may be left in English. Logs and the HTML
  // built from them are never committed; this test only reads the logs on this machine.
  const STATE = join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "session-state");
  const real = existsSync(STATE) ? readdirSync(STATE).map((d) => join(STATE, d, "events.jsonl")).filter(existsSync) : [];
  test("real logs", { skip: !real.length && "no Copilot session logs on this machine" }, () => {
    const left = new Set(), missing = new Set();
    for (const f of real) {
      const v = P.build(P.read(read(f)), 300, { home: homedir() });
      for (const m of messages(JSON.parse(JSON.stringify(v)))) {
        for (const d of NAMES) if (!leaf[d].has(m.k)) missing.add(`${d}: ${m.k}`);
        const s = F.value("en", messageOnly(m));
        if (TURKISH.test(s)) left.add(s.slice(0, 160));
      }
    }
    assert.deepEqual([...missing], []);
    assert.deepEqual([...left], []);
  });
});
