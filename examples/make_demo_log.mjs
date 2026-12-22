#!/usr/bin/env node
// Writes an entirely made-up Copilot CLI session log (events.jsonl).
//
// For the README images and for trying things out: it contains no data belonging to a real
// user, repository or company. The event structure imitates Copilot CLI 1.0.x logs.
//
//   node examples/make_demo_log.mjs            # examples/demo-events.jsonl
//   node copilot_log_player.mjs examples/demo-events.jsonl -o demo.html
//
// The ids (id, toolCallId, messageId…) are random on every run; timestamps and numbers are
// fixed. After regenerating, update examples/demo-expected.json too (see AGENTS.md, "Testing").
import { writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CWD = "/home/demo/projects/todo-app";
const MODEL = "gpt-demo";
const CHARS_PER_TOKEN = 4.6;
// The tool list at the start of the session (session.tool_baseline, Copilot 1.0.122+). The ui-docs MCP tools are deferred:
// the model finds them with tool_search_tool (example 3).
const CORE_TOOLS = ["bash", "read_bash", "write_bash", "stop_bash", "list_bash", "view", "edit", "create", "apply_patch",
  "glob", "rg", "web_fetch", "ask_user", "task", "read_agent", "write_agent", "list_agents", "skill",
  "tool_search_tool", "sql", "report_intent", "update_todo", "read_resource", "fetch_copilot_cli_documentation",
  "issues-search-issues"]; // the last one is a tool of the issues MCP server, loaded from the start
const DEFERRED_TOOLS = ["ui-docs-search-components", "ui-docs-get-component", "ui-docs-get-example"];
const TOOL_TOKENS = 9120, TOOL_COUNT = CORE_TOOLS.length;

let t = Date.UTC(2026, 0, 15, 9, 30, 0); // milliseconds
const events = [];
let convChars = 0;
let prevTin = 0;      // the previous input, sitting in the prompt cache
let totalNano = 0;    // nanoAIU spent over the session
let premium = 0;      // premium requests, counted per prompt
// Demo unit prices (nanoAIU / token); the ratios imitate the structure of real logs
const PRICE = { input: 10_000, cache_read: 1_000, cache_write: 12_500, output: 50_000 };
const SUB_PRICE = { ...PRICE, cache_write: 0 }; // the subagent's model: cache writes are free
const MAX_PROMPT = 128_000;      // the main model's input limit (maxPromptTokens in the log)
const SUB_MAX_PROMPT = 256_000;  // the subagent model's input limit

// ── Helpers ─────────────────────────────────────────────────────────────────
/** Number of characters (code points) */
const L = (s) => [...s].length;
/** Rounds half to even (the same rounding as the parser) */
function round(x) {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
}
/** JSON with ", " and ": " separators; with ascii=true, non-ASCII characters as \uXXXX */
function json(v, { ascii = false, indent = null } = {}) {
  const write = (x, d) => {
    if (x === null) return "null";
    if (typeof x === "string") {
      const s = JSON.stringify(x);
      return ascii ? s.replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) : s;
    }
    if (typeof x !== "object") return JSON.stringify(x);
    const isArray = Array.isArray(x);
    const parts = isArray ? x.map((a) => write(a, d + 1)) : Object.keys(x).map((k) => write(k, d + 1) + ": " + write(x[k], d + 1));
    const [a, b] = isArray ? ["[", "]"] : ["{", "}"];
    if (!parts.length) return a + b;
    if (indent === null) return a + parts.join(", ") + b;
    const p = " ".repeat(indent * (d + 1));
    return a + "\n" + parts.map((s) => p + s).join(",\n") + "\n" + " ".repeat(indent * d) + b;
  };
  return write(v, 0);
}
const seconds = () => new Date(t).toISOString().slice(0, 19) + "+00:00";
const hex24 = () => randomUUID().replace(/-/g, "").slice(0, 24);

function emit(typ, data, dtMs = 5) {
  t += dtMs;
  events.push({ type: typ, data, id: randomUUID(), timestamp: new Date(t).toISOString() });
}

function rules(title, n) {
  return Array.from({ length: n }, (_, i) =>
    `- ${title} rule ${i + 1}: keep changes small, follow the existing style, and don't add new dependencies unless needed.`).join("\n");
}

const skills = {
  "react-ui": "Guide to building UI with the project's React component library.",
  testing: "Rules for writing and running unit tests with Vitest.",
  "api-client": "Using the backend API client and handling its errors.",
  "git-workflow": "Rules for branches, commit messages and opening PRs.",
  i18n: "Adding translation keys and updating the language files.",
};
// Where a skill comes from (Copilot 1.0.114+ writes `<location>`: sdk, project, plugin, user)
const SKILL_LOCATION = { "git-workflow": "plugin" };
const skillList = Object.entries(skills).map(([k, v]) =>
  `<skill>\n<name>${k}</name>\n<description>${v}</description>\n<location>${SKILL_LOCATION[k] ?? "project"}</location>\n</skill>`).join("\n");
const SYSTEM = `You are an AI assistant using Copilot CLI. You help users with software engineering tasks.

<code_change_instructions>
${rules("Code change", 40)}
</code_change_instructions>

<environment_limitations>
${rules("Environment", 12)}
</environment_limitations>

<tools>
<bash>
${rules("bash tool", 60)}
</bash>
<view>
${rules("view tool", 10)}
</view>
<skill>
Load skills with the \`skill\` tool. Only their names and descriptions are below; the content is loaded when needed.
</skill>
<available_skills>
${skillList}
${rules("Skill choice", 25)}
</available_skills>
${rules("General tool", 120)}
</tools>

<custom_instruction>
# GitHub Copilot Instructions
This is a demo todo app (React + TypeScript + Vitest).
${rules("Project", 150)}
</custom_instruction>

<custom_instruction>
# AGENTS.md
${rules("Agent", 45)}
</custom_instruction>

<editing_constraints>
${rules("Editing", 15)}
</editing_constraints>
`;
const SYS_TOKENS = round(L(SYSTEM) / CHARS_PER_TOKEN);
let model = MODEL, sysTokens = SYS_TOKENS; // the main agent's; example 6 changes both

function hook(htype, inp, output = null, dur = 3) {
  const hid = randomUUID();
  emit("hook.start", { hookInvocationId: hid, hookType: htype, input: { ...inp, cwd: CWD } }, 2);
  const end = { hookInvocationId: hid, hookType: htype, success: true };
  if (output) end.output = output;
  emit("hook.end", end, dur);
}

/** The main model's usage record: the previous call's input is in the cache, the newly added part is written to it. */
function usage(outTokens, reasoningTokens, finishReason, cache, dtMs) {
  const tin = sysTokens + TOOL_TOKENS + round(convChars / CHARS_PER_TOKEN);
  const read = cache ? Math.min(prevTin, tin - 3) : 0;
  const write = tin - read - 3;
  prevTin = tin;
  const counts = { input: 3, cache_read: read, cache_write: write, output: outTokens };
  const nano = Object.keys(counts).reduce((s, k) => s + counts[k] * PRICE[k], 0);
  totalNano += nano;
  emit("session.usage_record", { usage: {
    model, inputTokens: tin, outputTokens: outTokens,
    cacheReadTokens: read, cacheWriteTokens: write, cacheTtlSeconds: 1800, reasoningTokens,
    toolTokenCount: TOOL_TOKENS, availableToolCount: TOOL_COUNT, maxPromptTokens: MAX_PROMPT,
    copilotUsage: { totalNanoAiu: nano, tokenDetails: Object.entries(counts).map(([k, v]) =>
      ({ tokenType: k, tokenCount: v, batchSize: 1_000_000, costPerBatch: PRICE[k] * 1_000_000, model })) },
    duration: dtMs, finishReason } }, dtMs);
}

function llmCall(turn, content = "", toolRequests = [], { reasoning = "", outTokens = 60, thinkMs = 2800, cache = true } = {}) {
  emit("assistant.turn_start", { turnId: String(turn) }, 3);
  if (!events.some((e) => e.type === "session.tool_baseline")) {
    emit("session.tool_baseline", { model: MODEL, surface: "demo", tools:
      [...CORE_TOOLS.map((name) => ({ name, deferred: false })), ...DEFERRED_TOOLS.map((name) => ({ name, deferred: true }))] }, 0);
  }
  usage(outTokens, 40, toolRequests.length ? "tool_calls" : "stop", cache, thinkMs);
  const reqs = [];
  for (const [name, args] of toolRequests) {
    reqs.push({ toolCallId: "call_" + hex24(), name, arguments: args, type: "function" });
    convChars += L(json(args, { ascii: true }));
  }
  convChars += L(content);
  emit("assistant.message", { messageId: randomUUID(), content, toolRequests: reqs, reasoningText: reasoning, model }, 2);
  return reqs;
}

function tool(req, result, { external = false, mcp = null, transport = "http", dur = 120, preMcp = true } = {}) {
  const cid = req.toolCallId, name = req.name;
  const start = { toolCallId: cid, toolName: name, arguments: req.arguments };
  if (mcp) Object.assign(start, { mcpServerName: mcp, mcpToolName: name.split(`${mcp}-`).slice(1).join(`${mcp}-`) || name, mcpTransport: transport });
  emit("tool.execution_start", start, 2);
  hook("preToolUse", { toolCalls: [{ id: cid, name, args: req.arguments }] });
  if (mcp && preMcp) hook("preMcpToolCall", { serverName: mcp, toolName: start.mcpToolName }, null, 1);
  if (external) {
    emit("external_tool.requested", { toolCallId: cid, toolName: name, arguments: req.arguments }, 2);
    emit("external_tool.completed", {}, dur);
  } else wait(dur);
  hook("postToolUse", { toolCallId: cid, toolName: name }, null, 1);
  emit("tool.execution_complete", { toolCallId: cid, success: true, result: { content: result } }, 2);
  convChars += L(result);
}

function wait(ms) {
  t += ms;
}

function user(text, extra = "", attachments = null) {
  hook("userPromptSubmitted", { prompt: text }, extra ? { additionalContext: extra } : null);
  const tr = `<current_datetime>${seconds()}</current_datetime>\n\n${text}` + (extra ? `\n\n<system_reminder>\n${extra}\n</system_reminder>` : "");
  hook("userPromptTransformed", { prompt: text, transformedPrompt: tr });
  emit("user.message", { content: text, transformedContent: tr, ...(attachments ? { attachments } : {}) }, 3);
  convChars += L(tr);
}

function checkpoint(premiumRequests) {
  emit("session.usage_checkpoint", { totalNanoAiu: totalNano, totalPremiumRequests: premiumRequests,
    modelCacheState: [{ modelId: MODEL, cacheTtlSeconds: 1800 }] });
}

function stop() {
  hook("agentStop", { stopReason: "end_turn" });
  premium += 1; // premium requests are counted per prompt, not per LLM call
  checkpoint(premium);
}

// ── Session ───────────────────────────────────────────────────────────────
emit("session.start", { sessionId: "demo-session", copilotVersion: "1.0.114-demo", selectedModel: "auto", context: { cwd: CWD } }, 0);
hook("sessionStart", { source: "new" });
emit("session.auto_mode_resolved", { chosenModel: MODEL, selectionReason: "Demo: automatic model choice.",
  categoryScores: { code_gen: 0.0042, tool_use: 0.0026, reasoning: 0.0254, debugging: 0.0031 } });
emit("system.message", { role: "system", content: SYSTEM });

// 1) hello
user("hello");
llmCall(0, "Hello! How can I help with the todo-app project?", [], { outTokens: 22, thinkMs: 1600, cache: false });
emit("assistant.turn_end", { turnId: "0" });
stop();

// 2) run the tests
wait(9000);
user("run the tests and summarize the result");
emit("model.turn_started", { kind: "turn_started", model: "mini-classifier" });
emit("model.messages_snapshot", { kind: "messages_snapshot", messages: [
  { role: "system", content: "Task: Detect whether the CURRENT MESSAGE expresses frustration with an AI coding assistant. Answer yes or no." },
  { role: "user", content: "run the tests and summarize the result" }, { role: "assistant", content: "no" }] });
emit("model.response", { kind: "response", response: "no" });
let r = llmCall(0, "", [["bash", { command: "npm test -- --run", description: "Run unit tests" }]],
  { reasoning: "The user wants the tests run. I should run the test script from package.json in single-run mode.", outTokens: 70 });
tool(r[0], "> todo-app@1.0.0 test\n> vitest --run\n\n ✓ src/store.test.ts (6 tests) 12ms\n ✓ src/utils/date.test.ts (4 tests) 5ms\n ✗ src/components/TodoItem.test.tsx (3 tests | 1 failed)\n   × calls onDelete when the delete button is clicked\n     → expected \"onDelete\" to be called 1 time, but got 0 times\n\n Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 12 passed (13)", { dur: 2400 });
emit("assistant.turn_end", { turnId: "0" });
r = llmCall(1, "", [["view", { path: "src/components/TodoItem.tsx" }]],
  { reasoning: "The failing test is about the delete button. I should look at the component to find out why.", outTokens: 45 });
tool(r[0], "1 export function TodoItem({ todo, onToggle, onDelete }: Props) {\n2   return (\n3     <li>\n4       <input type=\"checkbox\" checked={todo.done} onChange={() => onToggle(todo.id)} />\n5       <span>{todo.title}</span>\n6       <button aria-label=\"Delete\">×</button>\n7     </li>\n8   );\n9 }", { dur: 30 });
emit("assistant.turn_end", { turnId: "1" });
llmCall(2, "The tests ran: **12 of 13 tests passed, 1 failed.**\n\nThe failing one: `TodoItem` → \"calls onDelete when the delete button is clicked\". The cause: the delete button on line 6 of `TodoItem.tsx` has no `onClick`, so `onDelete` is never called.\n\nFix: `<button aria-label=\"Delete\" onClick={() => onDelete(todo.id)}>×</button>`. I can apply it if you like.", [],
  { reasoning: "Found the cause: the button has no onClick. I should summarize and suggest a fix.", outTokens: 190, thinkMs: 3400 });
emit("assistant.turn_end", { turnId: "2" });
stop();

// 3) skill + MCP
wait(15000);
user("use the react-ui skill to find a suitable confirm dialog component in the ui-docs MCP");
r = llmCall(0, "", [["skill", { skill: "react-ui" }]], { outTokens: 18, thinkMs: 2100 });
tool(r[0], 'Skill "react-ui" loaded successfully. Follow the instructions in the skill context.', { dur: 15 });
const SKILL_BODY = "# React UI\n\nIn this project the UI components come from the `@demo/ui` library.\n\n## Rules\n" + rules("Component", 30) + "\n\n## Finding components\nSearch the component docs with the `search-components` tool of the `ui-docs` MCP server. If the result is too large, narrow it with the `search` parameter.\n\n## Before adding a component\nCheck the team's tracker for an open request with the `issues-search-issues` tool (the `issues` MCP server).";
emit("skill.invoked", { name: "react-ui", path: `${CWD}/.github/skills/react-ui/SKILL.md`, content: SKILL_BODY }, 2);
convChars += L(SKILL_BODY);
emit("assistant.turn_end", { turnId: "0" });
r = llmCall(1, "", [["tool_search_tool", { query: "ui-docs MCP search components" }]],
  { reasoning: "The skill suggests the search-components tool of the ui-docs MCP. I need to find the tool first; it isn't in my context yet.", outTokens: 60, thinkMs: 2600 });
tool(r[0], '["ui-docs-search-components","ui-docs-get-component","ui-docs-get-example"]', { external: true, dur: 600 });
emit("assistant.turn_end", { turnId: "1" });
r = llmCall(2, "", [["ui-docs-search-components", {}]], { reasoning: "Found the tool. Let me list all components first.", outTokens: 30, thinkMs: 3100 });
tool(r[0], "Output too large to read at once (48.2 KB). Saved to: /tmp/copilot-tool-output-demo.txt\nConsider narrowing the request with the `search` parameter.", { mcp: "ui-docs", dur: 540 });
emit("assistant.turn_end", { turnId: "2" });
r = llmCall(3, "", [["ui-docs-search-components", { search: "confirm dialog" }]],
  { reasoning: "The result was too large. As the skill says, I should narrow it with the search parameter.", outTokens: 40, thinkMs: 2700 });
tool(r[0], json({ components: [
  { name: "ConfirmDialog", description: "Modal dialog with confirm/cancel buttons.", props: ["title", "message", "onConfirm", "onCancel", "danger"] },
  { name: "AlertDialog", description: "Information dialog with a single button.", props: ["title", "message", "onClose"] }] }, { indent: 2 }),
{ mcp: "ui-docs", dur: 210 });
emit("assistant.turn_end", { turnId: "3" });
r = llmCall(4, "", [["issues-search-issues", { query: "confirm dialog", state: "open" }]],
  { reasoning: "ConfirmDialog fits. The skill says to check the tracker for an open request before adding a component.", outTokens: 35, thinkMs: 2200 });
tool(r[0], json({ issues: [{ id: 42, title: "Ask before deleting a todo", state: "open", labels: ["ui"] }] }, { indent: 2 }),
  { mcp: "issues", transport: "stdio", dur: 180 });
emit("assistant.turn_end", { turnId: "4" });
llmCall(5, "I searched the `ui-docs` MCP and found the **`ConfirmDialog`** component: a modal with confirm/cancel buttons, and a `danger` prop for actions like deleting. The tracker has an open request for it (#42, \"Ask before deleting a todo\").\n\n```tsx\n<ConfirmDialog title=\"Delete this?\" message={todo.title} danger onConfirm={() => onDelete(todo.id)} onCancel={close} />\n```", [],
  { outTokens: 170, thinkMs: 2900 });
emit("assistant.turn_end", { turnId: "5" });
stop();

// 4) subagent (in the background). The event order imitates the structure of a real Copilot CLI 1.0.114 log:
//    the task tool returns at once → the main agent ends its turn → the subagent works with its own context (on another
//    model) → when it is done the CLI sends a notification, calls read_agent without asking the LLM and opens a new turn
//    for the main agent.
const SUB_ID = "todo-audit", SUB_MODEL = "demo-flash", SUB_NAME = "todo-audit";
const SUB_SYSTEM = "You are a general-purpose sub-agent of Copilot CLI. Complete the task you are given and report back.\n\n" + rules("Subagent", 70);
let subConv = 0, subPrev = 0;
let taskId;

function subEmit(typ, data, dtMs = 5) {
  emit(typ, data, dtMs);
  events.at(-1).agentId = SUB_ID;
}

/** A subagent LLM call: it doesn't see the main conversation, has its own system prompt and model, and starts with an empty cache.
 * The subagent's model doesn't charge for cache writes (like MAI Code 2 Flash in a real log): the write shows as 0,
 * the whole input is paid at the regular price, and the next call reads the start of the previous one from the cache. */
let subTotal = 0; // input + output tokens of the subagent's calls (subagent.completed: totalTokens)
function subLlm(turn, content = "", toolRequests = [], { outTokens = 80, thinkMs = 2400 } = {}) {
  subEmit("assistant.turn_start", { turnId: String(turn), parentToolCallId: taskId }, 3);
  const tin = round(L(SUB_SYSTEM) / CHARS_PER_TOKEN) + TOOL_TOKENS + round(subConv / CHARS_PER_TOKEN);
  const read = Math.floor(Math.min(subPrev, tin) / 128) * 128; // example: the start of the previous input, in 128-token blocks
  const write = 0;
  subPrev = tin;
  subTotal += tin + outTokens;
  const counts = { input: tin - read, cache_read: read, cache_write: write, output: outTokens };
  const nano = Math.floor(Object.keys(counts).reduce((s, k) => s + counts[k] * SUB_PRICE[k], 0) / 4); // a small model: cheaper
  totalNano += nano;
  subEmit("session.usage_record", { usage: {
    model: SUB_MODEL, inputTokens: tin, outputTokens: outTokens,
    cacheReadTokens: read, cacheWriteTokens: write, cacheTtlSeconds: 1800, reasoningTokens: 30,
    toolTokenCount: TOOL_TOKENS, availableToolCount: TOOL_COUNT, maxPromptTokens: SUB_MAX_PROMPT,
    copilotUsage: { totalNanoAiu: nano, tokenDetails: Object.entries(counts).map(([k, v]) =>
      ({ tokenType: k, tokenCount: v, batchSize: 1_000_000, costPerBatch: SUB_PRICE[k] * 250_000, model: SUB_MODEL })) },
    duration: thinkMs, finishReason: toolRequests.length ? "tool_calls" : "stop" } }, thinkMs);
  const reqs = toolRequests.map(([name, args]) => ({ toolCallId: "call_" + hex24(), name, arguments: args, type: "function" }));
  subConv += L(content) + toolRequests.reduce((s, [, a]) => s + L(json(a, { ascii: true })), 0);
  subEmit("assistant.message", { messageId: randomUUID(), content, toolRequests: reqs, model: SUB_MODEL }, 2);
  return reqs;
}

wait(20000);
user("start a subagent that scans the TODO comments and writes a report");
const TASK = "Find every TODO and FIXME comment under src/. For each one give the file, line and a short description; "
  + "group them by importance. Don't change any code, only write the report.";
r = llmCall(0, "", [["task", { description: "TODO report", prompt: TASK, agent_type: "general-purpose", name: SUB_NAME, mode: "background" }]],
  { reasoning: "The user wants me to hand the work to a subagent. I should write the task so it stands on its own; the subagent won't see this conversation.",
    outTokens: 120, thinkMs: 3000 });
taskId = r[0].toolCallId;
emit("tool.execution_start", { toolCallId: taskId, toolName: "task", arguments: r[0].arguments }, 2);
hook("preToolUse", { toolCalls: [{ id: taskId, name: "task", args: r[0].arguments }] });
emit("subagent.started", { toolCallId: taskId, agentName: "general-purpose", agentDisplayName: SUB_NAME,
  agentDescription: "TODO report", model: MODEL, agentType: "general-purpose", executionMode: "background" }, 4);
events.at(-1).agentId = SUB_ID;
const STARTED = `Agent started in background with agent_id: ${SUB_ID}. You will be notified when it completes.`;
hook("postToolUse", { toolCallId: taskId, toolName: "task" }, null, 1);
emit("tool.execution_complete", { toolCallId: taskId, success: true, result: { content: STARTED } }, 2);
convChars += L(STARTED);
emit("assistant.turn_end", { turnId: "0" });

// The subagent starts (at the same time as the main agent's 2nd turn)
emit("assistant.turn_start", { turnId: "1" }, 3);
subEmit("subagent.configured", { model: SUB_MODEL, contextTier: "default", multiTurn: false });
hook("subagentStart", { agentId: SUB_ID, agentType: "general-purpose", agentName: "general-purpose" });
const subTr = `<current_datetime>${seconds()}</current_datetime>\n\n${TASK}`;
subEmit("user.message", { content: TASK, transformedContent: subTr, source: `agent-${SUB_ID}`, parentAgentTaskId: taskId }, 3);
subEmit("system.message", { role: "system", content: SUB_SYSTEM });
subConv += L(subTr);
// The main agent ends the turn with a short reply; the subagent keeps working in the background
// (this turn is built by hand because llmCall writes turn_start itself: turn_start must come before the subagent's events)
usage(35, 10, "stop", true, 1500);
const WAIT = `I started the \`${SUB_NAME}\` subagent in the background. I'll summarize the result when it's done.`;
emit("assistant.message", { messageId: randomUUID(), content: WAIT, toolRequests: [], model: MODEL }, 2);
convChars += L(WAIT);
emit("assistant.turn_end", { turnId: "1" });
hook("agentStop", { stopReason: "end_turn" });

// The subagent's own loop: one tool, then the report
r = subLlm(0, "", [["bash", { command: "grep -rn 'TODO\\|FIXME' src/", description: "Find TODO comments" }]], { outTokens: 60 });
const GREP = "src/store.ts:41:  // TODO: show the localStorage error to the user\n"
  + "src/api/client.ts:17:  // FIXME: the timeout is a fixed 30 s, it should be configurable\n"
  + "src/components/TodoList.tsx:88:  // TODO: a separate view for an empty list\n"
  + "src/utils/date.ts:9:  // TODO: time zone tests are missing";
subEmit("tool.execution_start", { toolCallId: r[0].toolCallId, toolName: "bash", arguments: r[0].arguments }, 2);
hook("preToolUse", { toolCalls: [{ id: r[0].toolCallId, name: "bash", args: r[0].arguments }] });
events.at(-2).agentId = events.at(-1).agentId = SUB_ID;
wait(400);
hook("postToolUse", { toolCallId: r[0].toolCallId, toolName: "bash" }, null, 1);
events.at(-2).agentId = events.at(-1).agentId = SUB_ID;
subEmit("tool.execution_complete", { toolCallId: r[0].toolCallId, success: true, result: { content: GREP } }, 2);
subConv += L(GREP);
subEmit("assistant.turn_end", { turnId: "0", parentToolCallId: taskId });
const REPORT = "## TODO report (4 entries)\n\n**Important**\n- `src/api/client.ts:17`: fixed timeout (FIXME)\n- `src/store.ts:41`: the localStorage error isn't shown to the user\n\n"
  + "**Later**\n- `src/utils/date.ts:9`: time zone tests are missing\n- `src/components/TodoList.tsx:88`: empty list view";
subLlm(1, REPORT, [], { outTokens: 160, thinkMs: 3200 });
subEmit("assistant.turn_end", { turnId: "1", parentToolCallId: taskId });
subEmit("subagent.completed", { toolCallId: taskId, agentName: "general-purpose", agentDisplayName: SUB_NAME,
  model: MODEL, firstDispatchedModel: SUB_MODEL, totalToolCalls: 1, totalTokens: subTotal, durationMs: 6500 });
checkpoint(premium);
hook("subagentStop", { agentId: SUB_ID, agentName: "general-purpose", agentType: "general-purpose", stopReason: "end_turn" });

// The CLI wakes the main agent itself: a notification + read_agent without asking the LLM
hook("userPromptSubmitted", { prompt: "" });
const NOTE = `<system_notification>Agent "${SUB_NAME}" (general-purpose) has completed. Use read_agent to get the result.</system_notification>`;
emit("system.notification", { content: NOTE, kind: { type: "agent_idle", agentId: SUB_ID, agentType: "general-purpose",
  displayName: SUB_NAME, description: "TODO report" } }, 4);
convChars += L(NOTE);
const ra = { toolCallId: randomUUID(), name: "read_agent", arguments: { agent_id: SUB_ID, since_turn: 0 } };
emit("assistant.message", { messageId: randomUUID(), content: "", toolRequests: [ra] }, 2);
emit("tool.execution_start", { toolCallId: ra.toolCallId, toolName: "read_agent", arguments: ra.arguments }, 2);
emit("tool.execution_complete", { toolCallId: ra.toolCallId, success: true, result: { content: REPORT } }, 3);
convChars += L(REPORT);
llmCall(0, "The subagent finished the report: there are **4 TODO/FIXME** comments. The most important is the fixed timeout in `src/api/client.ts:17`. "
  + "I can fix that one first if you like.", [], { outTokens: 70, thinkMs: 2200 });
emit("assistant.turn_end", { turnId: "0" });
hook("agentStop", { stopReason: "end_turn" });
premium += 1;
checkpoint(premium);

// 5) /compact, then a question: the harness has the LLM summarize the conversation, and the next call gets the summary
// instead of the earlier messages. The two events follow a real log (Copilot CLI 1.0.125, /compact). The summarizing
// call has no session.usage_record; its tokens and cost are inside session.compaction_complete.
wait(15000);
const SUMMARY = "<overview>\nThe user is working on the todo-app project: they ran the tests, asked for a UI change with the project's "
  + "component library, and had a subagent list the TODO and FIXME comments.\n</overview>\n\n<history>\n"
  + "1. The user said hello.\n2. The user asked to run the tests; they passed.\n"
  + "3. The user asked for a UI change; the react-ui skill and the ui-docs and issues MCP servers were used.\n"
  + "4. The user asked for a TODO report; a background subagent found 4 entries.\n</history>\n\n<work_done>\n"
  + "- Tests run, all green.\n- TODO report written (4 entries).\n</work_done>\n\n<next_steps>\n"
  + "- Fix the fixed timeout in src/api/client.ts:17 if the user agrees.\n</next_steps>\n\n"
  + "<checkpoint_title>Tests, UI change and TODO report</checkpoint_title>";
{
  const attempt = randomUUID();
  const convTok = round(convChars / CHARS_PER_TOKEN), before = SYS_TOKENS + TOOL_TOKENS + convTok;
  const nMsg = events.filter((e) => !e.agentId && ["user.message", "assistant.message", "tool.execution_complete"].includes(e.type)).length;
  const base = { compactionAttemptId: attempt, systemTokens: SYS_TOKENS, toolDefinitionsTokens: TOOL_TOKENS, tokenLimit: MAX_PROMPT, trigger: "manual", execution: "direct" };
  emit("session.compaction_start", { ...base, model: MODEL, conversationTokens: convTok, currentTokens: before }, 30);
  const sumTok = round(L(SUMMARY) / CHARS_PER_TOKEN);
  const counts = { input: before, cache_read: 0, cache_write: 0, output: sumTok };
  const nano = Object.keys(counts).reduce((a, k) => a + counts[k] * PRICE[k], 0);
  totalNano += nano;
  emit("session.compaction_complete", { ...base, success: true, outcome: "applied", preCompactionMessagesLength: nMsg, messagesRemoved: nMsg - 2,
    preCompactionTokens: before, postCompactionTokens: SYS_TOKENS + TOOL_TOKENS + sumTok, tokensRemoved: convTok - sumTok,
    summaryContent: SUMMARY, conversationTokens: sumTok,
    compactionTokensUsed: { requestCount: 1, model: MODEL, inputTokens: before, outputTokens: sumTok, cacheReadTokens: 0, cacheWriteTokens: 0,
      copilotUsage: { totalNanoAiu: nano, tokenDetails: Object.entries(counts).map(([k, v]) =>
        ({ tokenType: k, tokenCount: v, batchSize: 1_000_000, costPerBatch: PRICE[k] * 1_000_000, model: MODEL })) } } }, 5200);
  checkpoint(premium);
  convChars = L(SUMMARY);                // the conversation now starts at the summary
  prevTin = SYS_TOKENS + TOOL_TOKENS;    // only the unchanged start of the request is still in the cache
}
wait(4000);
user("what have we done so far in this session?\nKeep it to three bullet points."); // two lines: the header shows "… (+1 line)"
llmCall(0, "So far: the tests ran green, the UI change used the project's component library, and a subagent listed 4 TODO/FIXME comments. "
  + "The open item is the fixed timeout in `src/api/client.ts:17`.", [], { outTokens: 48, thinkMs: 1900 });
emit("assistant.turn_end", { turnId: "0" });
stop();

// 6) an image and another model: the harness chooses the model again, writes a new system prompt, and nothing can be read
//    from the cache (a cache belongs to one model). The image is in the log once, as base64 (session.binary_asset).
/** A small PNG drawn here: a made-up screen with three todos, the last one without a delete button */
function demoPng(w = 240, h = 120) {
  const px = Buffer.alloc((w * 3 + 1) * h, 255);
  const rect = (x, y, rw, rh, c) => {
    for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) px.set(c, j * (w * 3 + 1) + 1 + i * 3);
  };
  for (let j = 0; j < h; j++) px[j * (w * 3 + 1)] = 0; // each line's filter byte
  rect(0, 0, w, 20, [47, 93, 170]);
  [90, 120, 70].forEach((len, i) => {
    const y = 32 + i * 28;
    rect(12, y, 14, 14, [120, 130, 145]); rect(14, y + 2, 10, 10, i ? [255, 255, 255] : [60, 160, 90]);
    rect(36, y + 4, len, 6, [70, 78, 92]);
    if (i < 2) rect(208, y, 16, 14, [200, 70, 70]);
  });
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (type, body) => {
    const d = Buffer.concat([Buffer.from(type), body]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    crc.writeUInt32BE((d.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, d, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
}
wait(30000);
{
  const png = demoPng(), image = { assetId: "sha256:" + createHash("sha256").update(png).digest("hex"), mimeType: "image/png", byteLength: png.length };
  model = "gpt-demo-large";
  emit("session.auto_mode_resolved", { chosenModel: model, selectionReason: "Demo: automatic model choice.",
    categoryScores: { code_gen: 0.4005, tool_use: 0.3529, reasoning: 0.5405, debugging: 0.2749 }, hasImage: true });
  emit("session.binary_asset", { ...image, type: "image", data: png.toString("base64") });
  user("one row has no delete button in this screenshot, which one?", "", [{ type: "file", path: `${CWD}/screenshot.png`, displayName: "screenshot.png", ...image }]);
  const system = SYSTEM.replace(/<editing_constraints>[\s\S]*?<\/editing_constraints>\n/, "");
  sysTokens = round(L(system) / CHARS_PER_TOKEN);
  emit("system.message", { role: "system", content: system });
  convChars += 1150 * CHARS_PER_TOKEN; // the image's tokens: part of the measured input, not written anywhere in the log
}
llmCall(0, "The third row: the first two have a red delete button on the right, the third one doesn't.", [], { outTokens: 40, thinkMs: 2600, cache: false });
emit("assistant.turn_end", { turnId: "0" });
stop();

// 7) stopped with Esc while the LLM was writing: no reply, no usage record and no agentStop hook, only `abort`
wait(12000);
user("write a long design document for the delete flow");
emit("assistant.turn_start", { turnId: "0" }, 3);
emit("assistant.turn_end", { turnId: "0" }, 2400);
emit("abort", { reason: "user_abort" }, 2);

const out = join(dirname(fileURLToPath(import.meta.url)), "demo-events.jsonl");
writeFileSync(out, events.map((e) => json(e) + "\n").join(""), "utf8");
console.log(`${out} · ${events.length} events`);
