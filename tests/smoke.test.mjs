// Smoke test: is the demo log processed end to end, and is the data in the shape the player expects?
//
// Run (from the repo root):  node --test
//
// No dependencies. Reads the demo log (examples/demo-events.jsonl) but does not regenerate it.
// It doesn't check what the browser draws (map arrows, header overflow); for that see the
// browser steps in AGENTS.md.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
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
const KINDS = new Set(["llm", "return", "tool", "hook", "main", "normal"]);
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
  const steps = data.prompts.flatMap((p) => p.steps);
  const contexts = steps.flatMap((s) => s.details.filter((b) => b.kind === "context").map((b) => [s, b]));

  test("same as the stored expected output", () => {
    // If you changed the parser on purpose: node copilot_log_player.mjs examples/demo-events.jsonl --json --guzel > examples/demo-expected.json
    assert.deepEqual(data, JSON.parse(read(EXPECTED)));
  });

  test("number of prompts and warnings", () => {
    assert.equal(data.prompts.length, 7);
    assert.deepEqual(data.warnings, [], "the demo log should have no unknown events");
  });

  test("step fields", () => {
    const [order] = templateColumns();
    for (const s of steps) {
      assert.ok(order.includes(s.from), s.label);
      assert.ok(order.includes(s.to), s.label);
      assert.ok(s.level >= 1 && s.level <= 5, s.label);
      assert.ok(KINDS.has(s.kind), s.label);
      assert.ok(isMessage(s.label) || (typeof s.label === "string" && s.label.trim()), "the label should be a message object or non-empty text");
      assert.ok(!("_k" in s), "the sort key must not leak into the data");
    }
  });

  test("every prompt ends with the reply", () => {
    for (const p of data.prompts) {
      const last = p.steps.at(-1);
      const label = p.steps.some((s) => s.label.k === "abort.label") ? "final.stopped.label" : "final.label";
      assert.deepEqual([last.from, last.to, last.label], ["cli", "user", { k: label }], p.no);
    }
  });

  test("model on LLM steps", () => {
    for (const s of steps) {
      if (s.to === "llm" || s.to === "side" || s.from === "llm") assert.ok(s.model, `every step to or from the LLM should carry the model: ${s.label}`);
    }
  });

  test("context total matches the measured one", () => {
    // The token total of the messages (the invisible part included) should equal the measured conversation tokens
    for (const [s, b] of contexts.filter(([, b]) => !b.unmeasured)) {
      assert.equal(b.system + b.tools + b.history, b.total, s.label);
      near(b.items.reduce((t, o) => t + o.token, 0), b.history, b.items.length, s.label);
    }
  });

  test("context window limit", () => {
    // Every call carries maxPromptTokens from the log; the main model and the subagent have separate limits
    assert.ok(contexts.length);
    for (const [, b] of contexts.filter(([, b]) => !b.unmeasured)) assert.ok(b.limit && b.total <= b.limit);
    assert.ok(new Set(contexts.map(([, b]) => b.limit)).size > 1, "the subagent's limit should differ from the main model's");
  });

  test("a multi-line prompt is shortened to a message", () => {
    // The template must write prompt texts with tx(): a string for one line, a message object for more
    const texts = data.prompts.map((p) => p.text);
    assert.equal(typeof texts[0], "string");
    assert.equal(texts[4].k, "content.moreLines");
    assert.equal(texts[4].p.n, 1);
    assert.doesNotMatch(read(TEMPLATE), /prompts\[[^\]]*\]\.text[^)]|nextP\.text\.(length|slice)/);
  });

  test("MCP steps name their server", () => {
    const calls = data.prompts.flatMap((p) => p.steps).filter((s) => s.to === "mcp" && s.kind === "tool");
    assert.ok(calls.length >= 3);
    for (const s of calls) for (const f of ["server", "transport", "tool"]) assert.equal(typeof s[f], "string", f);
    assert.deepEqual([...new Set(calls.map((s) => s.server))], ["ui-docs", "issues"]); // two servers: the template draws a stack
  });

  test("compaction: its own steps, and the summary replaces the earlier messages", () => {
    const p = data.prompts[4];
    assert.deepEqual(p.steps.slice(0, 3).map((s) => [s.from, s.to, s.level, s.label.k]),
      [["cli", "llm", 3, "compaction.label"], ["llm", "cli", 3, "compaction.done.label"], ["user", "cli", 1, "prompt.label"]]);
    assert.ok(p.steps[0].model, "the summarizing call names its model");
    assert.ok(p.steps[1].details.some((b) => b.kind === "cost" && b.cost.total > 0), "the summarizing call has its own cost");
    const ctx = p.steps.find((s) => s.label.k === "llm.call.label").details.find((b) => b.kind === "context");
    assert.deepEqual(ctx.items.map((it) => [it.role, it.new]), [["summary", true], ["user", true]]);
    assert.equal(ctx.items.reduce((a, it) => a + it.token, 0), ctx.history);
    const before = data.prompts[3].steps.filter((s) => s.label.k === "llm.call.label" && s.from === "cli").at(-1).details.find((b) => b.kind === "context");
    assert.ok(ctx.total < before.total, "the context is smaller after the compaction");
    const cost = p.steps.at(-1).details.find((b) => b.kind === "summary" && b.label.k === "cost.prompt.title");
    assert.ok(cost.rows.some(([k]) => k.k === "cost.prompt.compaction"));
  });

  test("an attached image, another model, a new system prompt", () => {
    const p = data.prompts[5], det = p.steps[0].details, call = p.steps.find((s) => s.from === "cli" && s.to === "llm");
    const img = det.find((b) => b.kind === "image");
    assert.match(img.src, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
    const auto = det.find((b) => b.label?.k === "prompt.auto.title");
    assert.equal(auto.level, 3);
    assert.equal(auto.rows[0][1], "gpt-demo-large");
    assert.equal(auto.rows[2][1].p.list[0].p.name, "reasoning", "scores: the highest first");
    const ctx = call.details[0], first = data.prompts[0].steps.find((s) => s.to === "llm").details[0];
    assert.equal(call.model, "gpt-demo-large");
    assert.ok(ctx.system_estimated && ctx.system < first.system && !first.system_estimated);
    assert.ok(!ctx.system_sections.some((x) => x.name.k === "system.section.editing_constraints"), "the sections are the new system prompt's");
    assert.deepEqual([ctx.changed.from, ctx.changed.to], ["gpt-demo", "gpt-demo-large"]);
    assert.ok(ctx.changed.after < ctx.changed.before && ctx.cold);
    assert.ok(ctx.items.some((it) => it.image && it.new && it.token === 0));
    assert.equal(ctx.items.find((it) => it.role === "hidden").text.p.images, 1);
  });

  test("a stopped request: no invented reply or token counts", () => {
    const p = data.prompts[6];
    assert.deepEqual(p.steps.filter((s) => s.level === 1).map((s) => s.label.k), ["prompt.label", "llm.call.label", "abort.label", "final.stopped.label"]);
    const call = p.steps.find((s) => s.to === "llm");
    assert.equal(call.model, "gpt-demo-large", "the latest automatic choice, not the session's first");
    assert.ok(call.details[0].unmeasured);
    assert.ok(!p.steps.at(-1).details.some((b) => b.label?.k === "common.shownReply"));
  });

  test("a call without a usage record doesn't shift the next calls' numbers", () => {
    const ev = (type, d = {}) => ({ type, data: d });
    const u = (n) => ev("session.usage_record", { usage: { inputTokens: n, outputTokens: 1, toolTokenCount: 10 } });
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a" }), ev("assistant.turn_start"), ev("session.error", { message: "x" }), ev("assistant.turn_end"),
      ev("assistant.turn_start"), u(200), ev("assistant.message", { content: "one" }), ev("assistant.turn_end")]);
    const ctx = d.prompts[0].steps.filter((s) => s.from === "cli" && s.to === "llm").map((s) => s.details[0]);
    assert.deepEqual(ctx.map((c) => [c.total, !!c.unmeasured]), [[0, true], [200, false]]);
  });

  test("a subagent's model choice isn't the main agent's; a list field of the wrong type is ignored", () => {
    const ev = (type, d = {}, x = {}) => ({ type, data: d, ...x });
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("session.auto_mode_resolved", { chosenModel: "main-model" }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a", attachments: {} }), ev("session.auto_mode_resolved", { chosenModel: "sub-model" }, { agentId: "x" }),
      ev("assistant.turn_start"), ev("assistant.turn_end"), ev("abort", { reason: "user_abort" })]);
    assert.equal(d.prompts[0].steps.find((s) => s.to === "llm").model, "main-model");
  });

  test("a file named with @, an image a tool returned, plan mode", () => {
    const ev = (type, d = {}) => ({ type, data: d });
    const img = { assetId: "sha256:1", mimeType: "image/svg+xml", byteLength: 5 };
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("session.binary_asset", { ...img, data: "AAAA" }), ev("session.mode_changed", { previousMode: "interactive", newMode: "plan" }),
      ev("user.message", { content: "a", transformedContent: "a", attachments: [{ type: "file", path: "/x/a.js", displayName: "@a.js", taggedFilesEntry: "* /x/a.js (5 lines)" }] }),
      ev("assistant.turn_start"), ev("assistant.message", { toolRequests: [{ toolCallId: "1", name: "view", arguments: { path: "/x/i.svg" } }] }),
      ev("tool.execution_start", { toolCallId: "1", toolName: "view", arguments: { path: "/x/i.svg" } }),
      ev("tool.execution_complete", { toolCallId: "1", success: true, result: { content: "ok", binaryResultsForLlm: [{ type: "image", ...img }] } }), ev("assistant.turn_end")]);
    const det = d.prompts[0].steps[0].details;
    assert.deepEqual(det.find((b) => b.label?.k === "attachment.title").rows, [["@a.js", "* /x/a.js (5 lines)"]]);
    assert.equal(det.find((b) => b.label?.k === "prompt.mode").rows[0][1], "plan");
    const back = d.prompts[0].steps.find((s) => s.from === "tools");
    assert.equal(back.details.find((b) => b.kind === "image").src, null, "only image types a browser draws safely are embedded");
  });

  test("a resume after the prompt keeps the prompt's own turns", () => {
    const ev = (type, d = {}) => ({ type, data: d });
    const u = { usage: { inputTokens: 100, outputTokens: 1, toolTokenCount: 10 } };
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a" }), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "one" }), ev("assistant.turn_end"), ev("session.shutdown"), ev("session.resume", { context: { cwd: "/x" } }),
      ev("user.message", { content: "b", transformedContent: "b" }), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "two" }), ev("assistant.turn_end")]);
    assert.deepEqual(d.prompts.map((p) => p.summary.llm), [1, 1]);
  });

  test("parallel MCP calls: each preMcpToolCall hook goes to its own call", () => {
    // The hook's input has no toolCallId, only the server and tool names; three calls start before their hooks run.
    const ev = (type, d = {}) => ({ type, data: d, timestamp: "2026-01-15T09:30:00.000Z" });
    const u = { usage: { inputTokens: 100, outputTokens: 1, toolTokenCount: 10 } };
    const st = (id, srv, tool) => ev("tool.execution_start", { toolCallId: id, toolName: `${srv}-${tool}`, mcpServerName: srv, mcpToolName: tool, mcpTransport: "http", arguments: {} });
    const hk = (id, srv, tool) => [ev("hook.start", { hookInvocationId: id, hookType: "preMcpToolCall", input: { serverName: srv, toolName: tool } }),
      ev("hook.end", { hookInvocationId: id, hookType: "preMcpToolCall", success: true })];
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a" }), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "", toolRequests: [["c1", "a-find"], ["c2", "b-list"], ["c3", "b-list"]].map(([toolCallId, name]) => ({ toolCallId, name, arguments: {}, type: "function" })) }),
      st("c1", "a", "find"), st("c2", "b", "list"), st("c3", "b", "list"), ...hk("h3", "b", "list"), ...hk("h2", "b", "list"), ...hk("h1", "a", "find"),
      ...["c1", "c2", "c3"].map((c) => ev("tool.execution_complete", { toolCallId: c, success: true, result: { content: "ok" } })),
      ev("assistant.turn_end"), ev("assistant.turn_start"), ev("session.usage_record", u), ev("assistant.message", { content: "done" }), ev("assistant.turn_end")]);
    const seq = d.prompts[0].steps.filter((x) => x.kind === "hook" || x.to === "mcp").map((x) => (x.kind === "hook" ? "hook " + JSON.parse(x.details[0].text).serverName : x.server));
    assert.deepEqual(seq, ["hook a", "a", "hook b", "b", "hook b", "b"]);
  });

  test("the final step lists the files the file tools touched", () => {
    // A path argument (view, edit, create) and the file lines of an apply_patch text; a failed call and a shell
    // command add nothing; a path under the working directory is written relative to it, so both forms meet.
    const ev = (type, d = {}) => ({ type, data: d, timestamp: "2026-01-15T09:30:00.000Z" });
    const u = { usage: { inputTokens: 100, outputTokens: 1, toolTokenCount: 10 } };
    const calls = [["c1", "view", { path: "/x/src/a.js" }], ["c2", "view", { path: "/x/src/a.js" }],
      ["c3", "apply_patch", "*** Begin Patch\n*** Update File: src/a.js\n@@\n-1\n+2\n*** Add File: b.txt\n+hi\n*** End Patch"],
      ["c4", "bash", { command: "rm /x/c.txt" }], ["c5", "view", { path: "/x/missing.js" }], ["c6", "create", { path: "/y/out.md" }]];
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a" }), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "", toolRequests: calls.map(([id, name, a]) => ({ toolCallId: id, name, arguments: a, type: "function" })) }),
      ...calls.flatMap(([id, name, a]) => [ev("tool.execution_start", { toolCallId: id, toolName: name, arguments: a }),
        ev("tool.execution_complete", id === "c5" ? { toolCallId: id, success: false, error: { message: "no such file" } }
          : { toolCallId: id, success: true, result: { content: "ok" } })]),
      ev("assistant.turn_end"), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "done" }), ev("assistant.turn_end")]);
    const b = d.prompts[0].steps.at(-1).details.find((x) => x.label && x.label.k === "final.files");
    assert.equal(b.level, 2);
    assert.equal(b.label.p.n, 3);
    assert.deepEqual(b.rows, [["src/a.js", "view ×2 · apply_patch"], ["b.txt", "apply_patch"], ["/y/out.md", "create"]]);
  });

  test("a refused tool, the permission outcome, and several tool requests in one reply", () => {
    // As in a real 1.0.128 log: a tool refused because nobody could approve it writes permission.requested/completed;
    // one refused by a rule has only error.code "denied". Neither has a result: the model gets error.message.
    const ev = (type, d = {}) => ({ type, data: d, timestamp: "2026-01-15T09:30:00.000Z" });
    const u = { usage: { inputTokens: 100, outputTokens: 1, toolTokenCount: 10, duration: 1200 } };
    const req = (id, name) => ({ toolCallId: id, name, arguments: { command: "x" }, type: "function" });
    const d = P.build([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }),
      ev("user.message", { content: "a", transformedContent: "a" }), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "", toolRequests: [req("c1", "bash"), req("c2", "bash"), req("c3", "view")] }),
      ev("tool.execution_start", { toolCallId: "c1", toolName: "bash" }),
      ev("permission.requested", { requestId: "r", permissionRequest: { kind: "shell", toolCallId: "c1" } }),
      ev("permission.completed", { requestId: "r", toolCallId: "c1", result: { kind: "denied-no-approval-rule-and-could-not-request-from-user" }, decisionSource: "unattended_fallback" }),
      ev("tool.execution_complete", { toolCallId: "c1", success: false, error: { message: "Permission denied: nobody to ask" } }),
      ev("tool.execution_start", { toolCallId: "c2", toolName: "bash" }),
      ev("tool.execution_complete", { toolCallId: "c2", success: false, error: { message: "denied by rule", code: "denied" } }),
      ev("tool.execution_start", { toolCallId: "c3", toolName: "view" }),
      ev("tool.execution_complete", { toolCallId: "c3", success: false, error: { message: "no such file" } }),
      ev("assistant.turn_end"), ev("assistant.turn_start"), ev("session.usage_record", u),
      ev("assistant.message", { content: "done" }), ev("assistant.turn_end")]);
    assert.deepEqual(d.warnings, []);
    const st = d.prompts[0].steps, keys = st.map((x) => x.label.k || x.label);
    assert.deepEqual(keys.filter((k) => /^tool\./.test(k)), ["tool.denied.label", "tool.refused.label", "tool.denied.label", "tool.refused.label", "tool.error.label"]);
    const asks = st.filter((x) => x.label.k === "llm.toolCall.label");
    assert.deepEqual(asks.map((x) => [x.description.p.n, x.description.p.i, x.ms]), [[3, 1, 1200], [3, 2, 1200], [3, 3, 1200]]);
    const first = st.find((x) => x.label.k === "tool.denied.label");
    assert.deepEqual(first.details.find((b) => b.kind === "summary").rows.map((r) => r[1]),
      ["shell", "denied-no-approval-rule-and-could-not-request-from-user", "unattended_fallback"]);
    assert.deepEqual(st.filter((x) => x.kind === "return" && x.from === "tools").map((x) => [x.details[0].text, "ms" in x]),
      [["Permission denied: nobody to ask", false], ["denied by rule", false], ["no such file", true]]);
    const ctx = st.filter((x) => x.label.k === "llm.call.label").at(-1).details.find((b) => b.kind === "context");
    assert.ok(ctx.items.some((it) => it.role === "tool" && it.text === "denied by rule"), "the next call's context holds the refusal");
  });

  test("tool list", () => {
    // session.tool_baseline is attached only to the main agent's calls; in the demo the ui-docs tools are deferred
    const isSub = (s) => s.label.k.startsWith("subagent.");
    const main = contexts.filter(([s]) => !isSub(s)).map(([, b]) => b);
    assert.ok(main.length && main.every((b) => b.tool_list));
    assert.ok(!contexts.some(([s, b]) => isSub(s) && b.tool_list));
    const tl = main[0].tool_list;
    assert.ok(tl.loaded.includes("tool_search_tool"));
    assert.ok(tl.deferred.includes("ui-docs-search-components"));
    assert.equal(tl.loaded.length, main[0].tool_count, "the number of tools in the context should equal availableToolCount");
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
    const names = contexts[0][1].system_sections.map((x) => x.name);
    assert.ok(names.some((x) => JSON.stringify(x) === JSON.stringify(group("project", 4))));
    assert.ok(names.some((x) => JSON.stringify(x) === JSON.stringify(group("plugin", 1))));
  });

  test("cost rows match the total", () => {
    // The amounts of the token type rows should equal totalNanoAiu from the log (allowing for rounding to whole numbers)
    const costs = contexts.map(([, b]) => b).filter((b) => b.cost);
    assert.ok(costs.length);
    for (const b of costs) near(b.cost.rows.reduce((t, r) => t + r.amount, 0), b.cost.total, b.cost.rows.length);
    // The demo also has a model with free cache writes (the subagent): the template explains it separately
    const free = costs.filter((b) => b.cost.rows.some((r) => r.type === "cache_write" && r.unit === 0));
    assert.ok(free.length, "no call with a free cache write");
    assert.ok(free.some((b) => b.cache_read > 0), "the next call of the free-write model should read from the cache");
  });
});

describe("Template", () => {
  test("every column has a name and a map position", () => {
    const [order, lanes, map] = templateColumns();
    assert.deepEqual(new Set(order), lanes, "ORDER and LANES should have the same columns");
    assert.deepEqual(new Set(order), map, "when you add a column, give it a position in MAP too");
  });

  test("the page's scripts have no syntax error", () => {
    // A slip in the template shows only in the browser (an empty page); compiling the scripts catches it here
    const scripts = [...read(TEMPLATE).matchAll(/<script(?: id="format")?>\n([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 2);
    for (const code of scripts) assert.doesNotThrow(() => new vm.Script(code));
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
      assert.equal(JSON.parse(m[1]).prompts.length, 7);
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
    assert.equal(r.stdout.trim().split("\n").length, 7);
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
      const r = spawnSync(SH, [join(ROOT, "skills", "replay", "replay.sh"), DEMO, "2,4", "--no-open"],
        { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
      assert.equal(r.status, 0, r.stderr);
      const out = r.stdout.trim();
      assert.equal(out, join(d, "replay", "demo-events.html"));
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

describe("Old Turkish option and URL names still work", () => {
  const run = (args, env) => spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), DEMO, ...args], { encoding: "utf8", env });

  test("builder options", () => {
    const [d, done] = tempDir();
    try {
      const en = run(["-o", join(d, "en.html"), "--title", "T", "--prompts", "2,4", "--monthly-credits", "300"]);
      const tr = run(["-o", join(d, "tr.html"), "--baslik", "T", "--promptlar", "2,4", "--aylik-kredi", "300"]);
      assert.equal(en.status, 0, en.stderr);
      assert.equal(tr.status, 0, tr.stderr);
      const html = read(join(d, "en.html"));
      assert.equal(html, read(join(d, "tr.html")));
      const data = JSON.parse(/const DATA = (\{.*?\}) \|\| dataFromEvents\(\);\n/s.exec(html)[1]);
      assert.deepEqual([data.title, data.prompts.map((p) => p.no), data.monthly_credits], ["T", [2, 4], 300]);
      assert.equal(run(["--json", "--guzel"]).stdout, run(["--json", "--pretty"]).stdout);
      assert.equal(run(["--json", "--pretty"]).stdout, read(EXPECTED));
    } finally {
      done();
    }
  });

  const SH = ["/bin/sh", "/usr/bin/sh"].find(existsSync);
  test("replay.sh options", { skip: !SH && "no sh" }, () => {
    const [d, done] = tempDir();
    try {
      const state = join(d, "session-state", "0123abcd-demo");
      mkdirSync(state, { recursive: true });
      writeFileSync(join(state, "events.jsonl"), read(DEMO));
      writeFileSync(join(state, "workspace.yaml"), "name: Demo session\n");
      const sh = (...args) => spawnSync(SH, [join(ROOT, "skills", "replay", "replay.sh"), ...args], { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
      const list = sh("--sessions");
      assert.equal(list.status, 0, list.stderr);
      assert.match(list.stdout, /^0123abcd {2}\S+ \S+ {2}Demo session$/m);
      assert.equal(sh("--oturumlar").stdout, list.stdout);
      for (const opt of ["--no-open", "--acma"]) {
        const r = sh("0123", opt);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim(), join(d, "replay", "0123abcd-demo.html"), opt);
      }
    } finally {
      done();
    }
  });

  /** The template's URL and saved-settings helpers, run in Node */
  function templateHelpers() {
    const t = read(TEMPLATE);
    const part = (from, to) => { const i = t.indexOf(from), j = t.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return t.slice(i, j); };
    const code = part("const UI_OLD=", "try{\n  const saved=") + part("const HASH_OLD=", "(function(){\n  const get=hashParams");
    const ctx = vm.createContext({ URLSearchParams });
    vm.runInContext(code + "\nthis.migrateUi=migrateUi; this.hashParams=hashParams;", ctx);
    return ctx;
  }

  test("URL parameters", () => {
    const { hashParams } = templateHelpers();
    const names = ["example", "level", "step", "panel", "notes", "theme", "present", "view", "lang"];
    const read = (hash) => { const get = hashParams(hash); return Object.fromEntries(names.map((k) => [k, get(k)])); };
    const en = read("#example=3&level=4&step=12&panel=0&notes=0&theme=light&present=1&view=map&lang=tr");
    const tr = read("#ornek=3&seviye=4&adim=12&panel=0&aciklama=0&tema=light&sunum=1&gorunum=map&dil=tr");
    assert.deepEqual(tr, en);
    assert.equal(read("#gorunum=harita").view, "harita", "the template maps harita/sira to map/sequence");
    assert.equal(read("#level=2&seviye=5").level, "2", "the English name wins");
    assert.equal(read("").level, null);
  });

  test("saved settings are migrated", () => {
    const { migrateUi } = templateHelpers();
    const old = { theme: "dark", zoom: 1.5, panelGizli: true, panelH: 30, tumuAcik: true, notGizli: false, gorunum: "harita", dil: "tr" };
    assert.deepEqual({ ...migrateUi(old) }, { theme: "dark", zoom: 1.5, panelHidden: true, panelHeight: 30, expandAll: true, notesHidden: false, view: "map", lang: "tr" });
    assert.deepEqual({ ...migrateUi({ gorunum: "sira", view: "map" }) }, { view: "map" }, "an English value already saved wins");
    assert.deepEqual({ ...migrateUi({ view: "sequence", lang: "en" }) }, { view: "sequence", lang: "en" });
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
    for (const x of ["system", "user", "assistant", "tool", "skill", "hidden"]) keys.add(`role.${x}`);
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
    assert.equal(t("en", "final.summary", { llm: 1, sub: 0, tool: 2, names: ["bash", "view"] }), "This request made 1 LLM call and 2 tool calls (bash · view).");
    assert.equal(t("tr", "final.summary", { llm: 3, sub: 2, tool: 0 }), "Bu istek için 3 LLM çağrısı (subagent'larda 2 tane daha) yapıldı.");
    assert.equal(t("tr", "cost.prompt.totalValue", { credits: 0.0781, usd: 0.000781, sub: true }), "0,078 AI kredisi (≈ 0,00078 $) · subagent dahil");
    assert.equal(t("en", "cost.prompt.totalValue", { credits: 1234.5, usd: 12.3456, sub: false }), "1,234.500 AI credits (≈ $12.35)");
    assert.equal(t("tr", "subagent.done.seconds", { s: 6.25 }), "6,2 sn", "half rounds to even");
    assert.equal(t("en", "cost.prompt.monthlyValue", { percent: 0.84, allowance: 3000 }), "0.840% (of a 3,000-credit monthly allowance)");
    assert.equal(t("tr", "cost.prompt.premiumValue", { n: "1.0" }), "1,0 (LLM çağrısı başına değil, prompt başına sayılır)", "a number as written in the log");
    assert.equal(F.value("en", { k: "content.moreLines", p: { text: "a", n: 1 } }), "a (+1 line)");
    assert.equal(F.value("tr", "x <temp file> y"), "x <geçici dosya> y");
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

describe("Likely secrets are masked", () => {
  // Built from pieces so that no secret scanner takes the samples for real keys
  const GH = "gh" + "p_" + "a1B2".repeat(9), AWS = "AKI" + "A" + "B2C3".repeat(4), JWT = ["eyJ" + "hbGci".repeat(3), "eyJ" + "zdWIi".repeat(3), "c2ln".repeat(4)].join(".");
  const KEY = "-----BEGIN RSA PRIVATE " + "KEY-----\\nMIIEabc+/=\\n-----END RSA PRIVATE " + "KEY-----";
  const SAMPLES = [
    [`token ${GH} here`, "token [REDACTED] here"],
    ["github_" + "pat_" + "x_9".repeat(14), "[REDACTED]"],
    ["sk-" + "ant-" + "api03-" + "aB-_9".repeat(6), "[REDACTED]"],
    ["sk-" + "p9Q".repeat(12), "[REDACTED]"],
    [`id=${AWS};`, "id=[REDACTED];"],
    ["AIz" + "a" + "Sy_-9".repeat(7), "[REDACTED]"],
    ["xox" + "b-" + "12-ab".repeat(5), "[REDACTED]"],
    [`Bearer ${JWT}`, "Bearer [REDACTED]"],
    [`pem ${KEY} end`, "pem [REDACTED] end"],
    ["postgres://admin:s3cr3t@db.example.com:5432/app", "postgres://[REDACTED]@db.example.com:5432/app"],
    [`${GH} and https://u:p@h/x`, "[REDACTED] and https://[REDACTED]@h/x"],
  ];
  // Look-alikes that must stay as they are
  const PLAIN = [
    "risk-assessment-procedure-document-for-the-new-team", "gh" + "p_short", AWS + "B2C3D4", "sk-" + "short",
    "http://localhost:3000/@scope/package", "git@github.com:owner/repo.git", "see https://example.com/a:b@c", "eyJhbGciOiJIUzI1NiJ9",
  ];
  const line = (text) => JSON.stringify({ type: "user.message", data: { content: text } });

  test("the parser masks the known formats and leaves look-alikes", () => {
    for (const [text, masked] of SAMPLES) {
      assert.equal(P.redact(text), masked);
      assert.equal(P.redact(masked), masked, "masking twice changes nothing");
    }
    for (const text of PLAIN) assert.equal(P.redact(text), text);
    const text = SAMPLES.map(([s]) => line(s)).join("\n");
    const events = P.read(text);
    assert.deepEqual(events.map((e) => e.data.content), SAMPLES.map(([, m]) => m.replaceAll("\\n", "\n")));
    assert.equal(events.redacted, SAMPLES.length + 1);
    const kept = P.read(text, { redact: false });
    assert.equal(kept[0].data.content, SAMPLES[0][0]);
    assert.equal(kept.redacted, 0);
  });

  test("the builder masks, and --no-redact keeps", () => {
    const [d, done] = tempDir();
    try {
      let seen = false;
      const log = read(DEMO).split("\n").map((l) => {
        if (seen || !l.includes("user.message")) return l;
        const e = JSON.parse(l);
        if (e.type !== "user.message") return l;
        seen = true;
        for (const k of ["content", "transformedContent"]) if (typeof e.data[k] === "string") e.data[k] += ` ${GH}`;
        return JSON.stringify(e);
      }).join("\n");
      assert.ok(seen);
      writeFileSync(join(d, "e.jsonl"), log);
      const run = (...args) => spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), join(d, "e.jsonl"), "-o", join(d, "o.html"), ...args], { encoding: "utf8" });
      const a = run();
      assert.equal(a.status, 0, a.stderr);
      assert.match(a.stderr, /likely secret/);
      assert.ok(!read(join(d, "o.html")).includes(GH));
      assert.ok(read(join(d, "o.html")).includes("[REDACTED]"));
      const b = run("--no-redact");
      assert.equal(b.status, 0, b.stderr);
      assert.ok(read(join(d, "o.html")).includes(GH));
    } finally {
      done();
    }
  });

  test("replay.sh and replay.ps1 carry the parser's table", () => {
    const rows = P.SECRET_ROWS.map((r) => JSON.stringify(r));
    const sh = [...read(join(ROOT, "skills", "replay", "replay.sh")).matchAll(/^ {4}s = mask\(s, "((?:[^"\\]|\\.)*)", (\d+), (\d+), "([^"]*)", "([^"]*)"\)$/gm)]
      .map((m) => JSON.stringify([m[1].replace(/\\(.)/g, "$1"), +m[2], +m[3], m[4], m[5]]));
    assert.deepEqual(sh, rows);
    const ps = [...read(join(ROOT, "skills", "replay", "replay.ps1")).matchAll(/^ {2}@\('([^']*)', (\d+), (\d+), '([^']*)', '([^']*)'\),?$/gm)]
      .map((m) => JSON.stringify([m[1], +m[2], +m[3], m[4], m[5]]));
    assert.deepEqual(ps, rows);
  });

  const SH = ["/bin/sh", "/usr/bin/sh"].find(existsSync);
  test("replay.sh masks the embedded log the same way", { skip: !SH && "no sh" }, () => {
    const [d, done] = tempDir();
    try {
      mkdirSync(join(d, "session-state"));
      const lines = [...SAMPLES.map(([s]) => s), ...PLAIN].map(line);
      writeFileSync(join(d, "s.jsonl"), lines.join("\n") + "\n");
      const sh = (...args) => spawnSync(SH, [join(ROOT, "skills", "replay", "replay.sh"), join(d, "s.jsonl"), "--no-open", ...args], { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
      const page = (r) => {
        assert.equal(r.status, 0, r.stderr);
        const html = read(r.stdout.trim());
        return [/id="events">\n([\s\S]*?)<\/script>/.exec(html)[1].split("\n").filter((x) => x.trim()), JSON.parse(/id="settings">\n([\s\S]*?)\n<\/script>/.exec(html)[1])];
      };
      const [masked, cfg] = page(sh());
      assert.deepEqual(masked, lines.map((l) => P.redact(l)));
      assert.ok(!masked.join("\n").includes(GH));
      assert.equal(cfg.redact, undefined);
      const [kept, cfg2] = page(sh("--no-redact"));
      assert.deepEqual(kept, lines);
      assert.equal(cfg2.redact, false);
    } finally {
      done();
    }
  });

  // PowerShell is rarely on a development machine: set PWSH to its path, or have pwsh/powershell on PATH.
  const PWSH = process.env.PWSH || ["pwsh", "powershell"].find((c) => spawnSync(c, ["-NoLogo", "-NoProfile", "-Command", "1"]).status === 0);
  test("replay.ps1 writes the same page as replay.sh, line breaks aside", { skip: (!SH && "no sh") || (!PWSH && "no PowerShell (set PWSH)") }, () => {
    const [d, done] = tempDir();
    try {
      const dir = join(d, "session-state", "demo1234-aaaa");
      mkdirSync(dir, { recursive: true });
      const extra = [...SAMPLES.map(([s]) => s), ...PLAIN, "Türkçe ığüşöç İĞÜŞÖÇ <script>x</script> <!-- y"].map(line);
      writeFileSync(join(dir, "events.jsonl"), read(DEMO).trimEnd() + "\n" + extra.join("\n") + "\n");
      writeFileSync(join(dir, "workspace.yaml"), 'id: demo1234-aaaa\nname: "Deneme: ığüş"\nclient_name: vscode-agent-host\n');
      const env = { ...process.env, COPILOT_HOME: d, POWERSHELL_TELEMETRY_OPTOUT: "1" };
      const out = (cmd, pre, args) => {
        const r = spawnSync(cmd, [...pre, "--no-open", ...args], { encoding: "utf8", env });
        assert.equal(r.status, 0, r.stderr);
        return read(r.stdout.trim()).replace(/\r?\n/g, "");
      };
      for (const args of [[], ["--no-redact"], ["2,5"], ["demo12", "3-4", "--no-redact"]]) {
        const a = out(SH, [join(ROOT, "skills", "replay", "replay.sh")], args);
        const b = out(PWSH, ["-NoLogo", "-NoProfile", "-File", join(ROOT, "skills", "replay", "replay.ps1")], args);
        assert.ok(a === b, `different pages with ${JSON.stringify(args)}`);
        assert.ok(a.includes('"client": "vscode-agent-host"') && a.includes("Deneme: ığüş"));
        assert.equal(a.includes(GH), args.includes("--no-redact"));
      }
    } finally {
      done();
    }
  });
});

describe("Messages and work outside the usual prompt → reply order", () => {
  // Each log below repeats the event order of a real Copilot CLI 1.0.128 session (28 December 2026) with made-up content.
  const ev = (type, d = {}, x = {}) => ({ type, data: d, timestamp: "2026-01-15T09:30:00.000Z", ...x });
  const usage = (credits = 1) => ev("session.usage_record", { usage: { inputTokens: 100, outputTokens: 2, toolTokenCount: 10, copilotUsage: { totalNanoAiu: credits * 1e9, tokenDetails: [{ tokenType: "input", tokenCount: 100, batchSize: 1, costPerBatch: credits * 1e7 }] } } });
  const user = (content, x = {}) => ev("user.message", { content, transformedContent: content, delivery: "idle", ...x });
  const says = (content, ...reqs) => ev("assistant.message", { content, toolRequests: reqs.map(([toolCallId, name, a = {}]) => ({ toolCallId, name, arguments: a, type: "function" })) });
  const start = (id, name) => ev("tool.execution_start", { toolCallId: id, toolName: name, arguments: {} });
  const end = (id, content) => ev("tool.execution_complete", { toolCallId: id, success: true, result: { content } });
  const on = ev("assistant.turn_start"), off = ev("assistant.turn_end");
  const turn = (...xs) => [ev("assistant.turn_start"), usage(), ...xs, ev("assistant.turn_end")];
  const hook = (hookType, id, output) => [ev("hook.start", { hookInvocationId: id, hookType }), ev("hook.end", { hookInvocationId: id, hookType, success: true, output })];
  const shellDone = (id = "0") => ev("system.notification", { content: `<system_notification>shell ${id} completed</system_notification>`, kind: { type: "shell_completed", shellId: id } });
  const HARNESS_ID = "c9b434a5-dc53-4435-8c29-22724a4b3867";
  // Fresh objects every time: the parser compares events by identity
  const make = (...xs) => P.build(JSON.parse(JSON.stringify([ev("session.start", { context: { cwd: "/x" } }), ev("system.message", { content: "s" }), ...xs])));
  const keys = (p, level = 5) => p.steps.filter((x) => x.level <= level).map((x) => (x.label.k === "hook.label" ? x.title.p.type ?? "hook" : x.label.k || x.label));
  const call = (p, n = 1) => p.steps.filter((x) => x.label.k === "llm.call.label")[n - 1];
  const context = (p, n) => call(p, n).details.find((b) => b.kind === "context");
  const block = (st, k) => st.details.find((b) => b.label && b.label.k === k);

  test("a message sent while the agent works belongs to the call it joins", () => {
    // user.message comes after the turn's assistant.turn_start; the harness reads the background command by itself first
    const d = make(user("one"), ...turn(says("", ["c1", "bash"]), start("c1", "bash"), end("c1", "moved to background")),
      on, ...hook("userPromptSubmitted", "h2"), user("two", { delivery: "steering" }), shellDone(), says("", [HARNESS_ID, "read_bash"]), start(HARNESS_ID, "read_bash"), end(HARNESS_ID, "output"),
      usage(3), says("BANANA"), off);
    assert.equal(d.prompts.length, 2);
    assert.deepEqual(d.prompts.map((p) => [p.summary.llm, p.summary.credits]), [[1, 1], [1, 3]]);
    assert.deepEqual(keys(d.prompts[0], 2).slice(-1), ["final.steered.label"]);
    assert.ok(!keys(d.prompts[0]).includes("llm.reply.label"), "no empty reply");
    assert.deepEqual(keys(d.prompts[1]), ["prompt.label", "userPromptSubmitted", "notification.label", "tool.harness.label", "tool.result.label", "llm.call.label", "llm.reply.label", "final.label"]);
    assert.equal(d.prompts[1].steps.at(-1).details[0].text, "BANANA");
    const fresh = context(d.prompts[1]).items.filter((x) => x.new).map((x) => x.text);
    for (const x of ["two", "output", "moved to background"]) assert.ok(fresh.includes(x), x);
    assert.ok(!fresh.includes("one"));
    assert.equal(block(d.prompts[1].steps[0], "prompt.sent.title").rows[0][1].k, "prompt.sent.steering");
  });

  test("a background command that ends after the reply wakes the agent in the same prompt", () => {
    const d = make(user("go"), ...turn(says("started")), ...hook("agentStop", "h1"), shellDone(), says("", [HARNESS_ID, "read_bash"]), start(HARNESS_ID, "read_bash"), end(HARNESS_ID, "finished"),
      ...turn(says("it finished")), ...hook("agentStop", "h2"));
    assert.equal(d.prompts.length, 1);
    const p = d.prompts[0];
    assert.deepEqual([p.summary.llm, p.summary.credits], [2, 2]);
    assert.deepEqual(keys(p, 2), ["prompt.label", "llm.call.label", "llm.reply.label", "llm.interim.label", "notification.label", "tool.harness.label", "tool.result.label", "llm.call.label", "llm.reply.label", "final.label"]);
    assert.equal(p.steps.find((x) => x.label.k === "llm.interim.label").description.p.why, "other");
    assert.equal(p.steps.find((x) => x.label.k === "tool.harness.label").description.k, "tool.harness.other");
    assert.equal(p.steps.at(-1).details[0].text, "it finished");
  });

  test("autopilot: the harness's own messages stay in the prompt, the summary is the reply", () => {
    const d = make(ev("session.mode_changed", { newMode: "autopilot" }), user("do it"), ...turn(says("hello")), ...hook("agentStop", "h1"), ...hook("userPromptSubmitted", "h2"),
      ev("user.message", { content: "", transformedContent: "You have not marked the task as complete", source: "autopilot" }),
      ...turn(says("", ["c1", "task_complete"]), start("c1", "task_complete"), end("c1", "ok"), ev("session.task_complete", { summary: "All done", success: true })),
      ...hook("agentStop", "h3"), ev("session.warning", { warningType: "x", message: "limit reached" }));
    assert.deepEqual(d.warnings, []);
    assert.equal(d.prompts.length, 1);
    const p = d.prompts[0];
    assert.equal(p.steps.find((x) => x.label.k === "llm.interim.label").description.p.why, "autopilot");
    assert.match(block(call(p, 2), "llm.call.continuation").text, /not marked/);
    assert.ok(context(p, 2).items.some((x) => x.new && x.title.k === "context.msg.continuation"));
    assert.equal(p.steps.at(-1).details[0].text, "All done");
    assert.equal(block(p.steps.at(-1), "final.warning").text, "limit reached");
  });

  test("a prompt the user didn't type (/after) says so", () => {
    const d = make(user("[Scheduled prompt #1]\nping", { source: "schedule-1" }), ...turn(says("pong")));
    const st = d.prompts[0].steps[0];
    assert.equal(st.title.k, "prompt.sent.bySource");
    assert.equal(st.details[0].label.k, "prompt.sent.content");
    assert.deepEqual(block(st, "prompt.sent.title").rows.map((r) => r[1]), ["schedule-1"]);
  });

  test("!command: run by the user, seen by the LLM in the next call, not a tool call of the LLM", () => {
    const bang = (id, command, out) => [ev("tool.user_requested", { toolCallId: id, toolName: "local_shell", arguments: { command } }), ev("tool.execution_complete", { toolCallId: id, isUserRequested: true, success: true, result: { content: out } })];
    const d = make(user("one"), ...turn(says("1")), ...bang("u1", "echo plum", "plum"), user("two"), ...turn(says("2")), ...bang("u2", "pwd", "/x"));
    assert.deepEqual(d.warnings, []);
    assert.deepEqual(d.prompts.map((p) => p.summary.tools), [0, 0]);
    assert.deepEqual(keys(d.prompts[0], 2), ["prompt.label", "llm.call.label", "llm.reply.label", "final.label"]);
    assert.deepEqual(keys(d.prompts[1], 2), ["userTool.label", "tool.result.label", "prompt.label", "llm.call.label", "llm.reply.label", "final.label"]);
    const item = context(d.prompts[1]).items.find((x) => x.title.k === "context.msg.userTool");
    assert.ok(item.new && item.text === "echo plum\nplum");
  });

  test("without an agentStop hook the next prompt's own hook isn't left in the earlier prompt", () => {
    const d = make(...hook("userPromptSubmitted", "h1"), user("one"), ...turn(says("1")), ...hook("userPromptSubmitted", "h2"), user("two"), ...turn(says("2")));
    assert.deepEqual(d.prompts.map((p) => keys(p).filter((k) => k === "userPromptSubmitted").length), [1, 1]);
  });

  test("/rewind: the removed prompt leaves nothing behind, the log's message is shown", () => {
    const d = make(user("one"), ...turn(says("1")), ...hook("agentStop", "h1"), ...hook("userPromptSubmitted", "h2"), ev("session.info", { infoType: "rewind", message: "Rewound the conversation." }),
      ...hook("userPromptSubmitted", "h3"), user("two"), ...turn(says("2")));
    const p = d.prompts[1];
    assert.equal(keys(p).filter((k) => k === "userPromptSubmitted").length, 1);
    assert.equal(block(p.steps[0], "prompt.rewind.title").rows[0][1], "Rewound the conversation.");
  });

  test("a hook that blocks a tool, a custom agent, a document, text next to a tool request", () => {
    const d = make(ev("subagent.selected", { agentName: "doc-writer" }), user("go", { attachments: [{ type: "file", displayName: "note.pdf", path: "/x/note.pdf", mimeType: "application/pdf", assetId: "sha256:1", byteLength: 2048 }] }),
      ...turn(says("I'll remove it"), says("", ["c1", "bash"]), start("c1", "bash"), ...hook("preToolUse", "h1", { c1: "Denied by preToolUse hook: off limits" }),
        ev("tool.execution_complete", { toolCallId: "c1", success: false, error: { message: "Denied by preToolUse hook: off limits", code: "denied" } })), ...turn(says("ok")));
    const st = d.prompts[0].steps;
    assert.equal(st.find((x) => x.label.k === "tool.denied.label").description.k, "tool.denied.byHook");
    assert.deepEqual(block(st[0], "prompt.mode").rows.map((r) => r[1]), ["doc-writer"]);
    assert.equal(block(st[0], "attachment.title").rows[0][1].k, "attachment.file");
    assert.equal(block(st.find((x) => x.label.k === "llm.toolCall.label"), "llm.toolCall.alsoText").text, "I'll remove it");
  });

  test("the plan approval names its own tool", () => {
    const d = make(user("plan"), ...turn(says("", ["c1", "exit_plan_mode"]), start("c1", "exit_plan_mode"), ev("human_response.recorded", { toolCallId: "c1" }), end("c1", "Plan approved!")), ...turn(says("done")));
    const ask = d.prompts[0].steps.find((x) => x.label.k === "tool.ask.label");
    assert.deepEqual([ask.label.p.name, ask.description.k], ["exit_plan_mode", "tool.ask.plan"]);
  });

  test("a turn the model ends without writing anything isn't shown as an empty box", () => {
    const p = make(user("go"), ...turn(says("", ["c1", "bash"]), start("c1", "bash"), end("c1", "ok")), ...turn(says(""))).prompts[0];
    assert.deepEqual(keys(p, 1), ["prompt.label", "llm.call.label", "llm.call.label", "llm.emptyReply.label", "final.noReply.label"]);
    assert.ok(!p.steps.at(-1).details.some((b) => b.label?.k === "common.shownReply"));
  });

  test("a subagent of an earlier prompt that ends in the middle of the next one doesn't take its work", () => {
    // Made up from the shell command's order; in the one real try the harness wrote no notification here
    const sub = (type, d = {}) => ev(type, d, { agentId: "a1" });
    const d = make(user("one"), ...turn(says("", ["c1", "task"]), start("c1", "task"), sub("subagent.started", { toolCallId: "c1", agentName: "x" }), end("c1", "Agent started in background")), ...turn(says("started")), ...hook("agentStop", "h1"),
      user("two"), ...turn(says("", ["c2", "bash"]), start("c2", "bash"), sub("subagent.completed", { toolCallId: "c1" }), end("c2", "ok")),
      ev("system.notification", { content: "agent done", kind: { type: "agent_idle", agentId: "a1" } }), ...turn(says("two is done")), ...hook("agentStop", "h2"));
    assert.deepEqual(d.prompts.map((p) => p.summary.llm), [2, 2]);
    assert.equal(d.prompts[1].steps.at(-1).details[0].text, "two is done");
    assert.ok(keys(d.prompts[1]).includes("notification.label") && !keys(d.prompts[0]).includes("notification.label"));
  });

  test("two subagents the main agent waits for: results come after their work, steps say whose they are", () => {
    const sub = (id, name, call_) => ev("subagent.started", { toolCallId: call_, agentName: name, agentDisplayName: name }, { agentId: id });
    const of = (id, ...xs) => xs.map((e) => ({ ...e, agentId: id }));
    const work = (id, text) => of(id, user("task " + id, { source: "agent-1" }), ev("system.message", { content: "s" }), ev("assistant.turn_start"), usage(), says(text), ev("assistant.turn_end"));
    const d = make(user("go"), on, usage(), says("", ["c1", "task"], ["c2", "task"]), start("c1", "task"), start("c2", "task"), sub("a1", "first", "c1"), sub("a2", "second", "c2"),
      ...work("a1", "r1"), ...work("a2", "r2"), ...of("a1", ev("subagent.completed", { toolCallId: "c1" })), end("c1", "r1"), ...of("a2", ev("subagent.completed", { toolCallId: "c2" })), end("c2", "r2"), off,
      ...turn(says("done")));
    const st = d.prompts[0].steps, at = (f) => st.findIndex(f);
    assert.ok(at((x) => x.from === "agent" && x.label.k === "tool.result.label") > at((x) => x.label.k === "subagent.done.label"));
    assert.deepEqual(st.filter((x) => x.label.k === "subagent.done.label").map((x) => x.description.k), ["subagent.done.waited", "subagent.done.waited"]);
    assert.deepEqual(st.filter((x) => x.label.k === "subagent.llm.label").map((x) => x.title.p.who.p.agent), ["first", "second"]);
  });
});

describe("The client that ran the harness (workspace.yaml: client_name)", () => {
  const yaml = 'id: demo\nlast_client_name: other\nclient_name: vscode-agent-host\n';
  const SH = ["/bin/sh", "/usr/bin/sh"].find(existsSync);

  test("builder: read from the file next to the log, Copilot CLI text without it", () => {
    const [d, done] = tempDir();
    try {
      writeFileSync(join(d, "events.jsonl"), read(DEMO));
      const run = () => JSON.parse(spawnSync(process.execPath, [join(ROOT, "copilot_log_player.mjs"), join(d, "events.jsonl"), "--json"], { encoding: "utf8" }).stdout);
      assert.equal(run().client, null);
      writeFileSync(join(d, "workspace.yaml"), yaml);
      const data = run();
      assert.equal(data.client, "vscode-agent-host");
      const first = data.prompts[0].steps.find((s) => s.from === "user");
      assert.equal(first.description.p.client, "vscode-agent-host");
      for (const [lang, F] of Object.entries(LANGS)) {
        for (const [client, name] of [["vscode-agent-host", "VS Code Agent Host"], ["github/cli", "Copilot CLI"], ["some-new-client", "some-new-client"]]) {
          assert.ok(F.lane.cli.sub.includes(`${client} {${name}}`) || client === "some-new-client", `${lang}: lane.cli.sub ${client}`);
          assert.ok(F.prompt.text.includes("{client, select,"), `${lang}: prompt.text`);
        }
      }
    } finally {
      done();
    }
  });

  test("replay.sh passes it in the settings", { skip: !SH && "no sh" }, () => {
    const [d, done] = tempDir();
    try {
      mkdirSync(join(d, "session-state", "abc"), { recursive: true });
      const log = join(d, "session-state", "abc", "events.jsonl");
      writeFileSync(log, read(DEMO));
      const cfg = () => {
        const r = spawnSync(SH, [join(ROOT, "skills", "replay", "replay.sh"), log, "--no-open"], { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
        assert.equal(r.status, 0, r.stderr);
        return JSON.parse(/id="settings">\n([\s\S]*?)\n<\/script>/.exec(read(r.stdout.trim()))[1]);
      };
      assert.equal(cfg().client, undefined);
      writeFileSync(join(d, "session-state", "abc", "workspace.yaml"), yaml);
      assert.equal(cfg().client, "vscode-agent-host");
    } finally {
      done();
    }
  });
});
