#!/usr/bin/env node
// Tamamen uydurma bir Copilot CLI oturum logu (events.jsonl) üretir.
//
// README görselleri ve denemeler için: gerçek bir kullanıcıya, repoya veya şirkete
// ait hiçbir veri içermez. Olay yapısı Copilot CLI 1.0.x loglarını taklit eder.
//
//   node examples/make_demo_log.mjs            # examples/demo-events.jsonl
//   node copilot_log_player.mjs examples/demo-events.jsonl -o demo.html
//
// Kimlikler (id, toolCallId, messageId…) her çalıştırmada rastgeledir; zaman damgaları ve
// sayılar sabittir. Yeniden ürettikten sonra examples/demo-beklenen.json'u da güncelleyin
// (bkz. AGENTS.md, "Test yöntemi").
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CWD = "/home/demo/projects/todo-app";
const MODEL = "gpt-demo";
const CHARS_PER_TOKEN = 4.6;
// Oturum başındaki tool listesi (session.tool_baseline, Copilot 1.0.122+). ui-docs MCP tool'ları ertelenir:
// model onları tool_search_tool ile bulur (örnek 3).
const CORE_TOOLS = ["bash", "read_bash", "write_bash", "stop_bash", "list_bash", "view", "edit", "create", "apply_patch",
  "glob", "rg", "web_fetch", "ask_user", "task", "read_agent", "write_agent", "list_agents", "skill",
  "tool_search_tool", "sql", "report_intent", "update_todo", "read_resource", "fetch_copilot_cli_documentation"];
const DEFERRED_TOOLS = ["ui-docs-search-components", "ui-docs-get-component", "ui-docs-get-example"];
const TOOL_TOKENS = 9120, TOOL_COUNT = CORE_TOOLS.length;

let t = Date.UTC(2026, 0, 15, 9, 30, 0); // milisaniye
const events = [];
let convChars = 0;
let prevTin = 0;      // önbellekte duran önceki girdi (prompt cache)
let totalNano = 0;    // oturum boyunca harcanan nanoAIU
let premium = 0;      // prompt başına sayılan premium istek
// Demo birim fiyatları (nanoAIU / token); oranlar gerçek loglardaki yapıyı taklit eder
const PRICE = { input: 10_000, cache_read: 1_000, cache_write: 12_500, output: 50_000 };
const SUB_PRICE = { ...PRICE, cache_write: 0 }; // subagent modeli: cache'e yazma ücretsiz
const MAX_PROMPT = 128_000;      // ana modelin girdi sınırı (logda maxPromptTokens)
const SUB_MAX_PROMPT = 256_000;  // subagent modelinin girdi sınırı

// ── Yardımcılar ─────────────────────────────────────────────────────────────
/** Karakter sayısı (kod noktası) */
const L = (s) => [...s].length;
/** Yarımı çifte yuvarlar (sayılar mevcut demo logla aynı kalsın diye) */
function yuvarla(x) {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
}
/** JSON; ayırıcılar ", " ve ": ", ascii=true ise ASCII dışı karakterler \uXXXX */
function json(v, { ascii = false, girinti = null } = {}) {
  const yaz = (x, d) => {
    if (x === null) return "null";
    if (typeof x === "string") {
      const s = JSON.stringify(x);
      return ascii ? s.replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) : s;
    }
    if (typeof x !== "object") return JSON.stringify(x);
    const dizi = Array.isArray(x);
    const parca = dizi ? x.map((a) => yaz(a, d + 1)) : Object.keys(x).map((k) => yaz(k, d + 1) + ": " + yaz(x[k], d + 1));
    const [a, b] = dizi ? ["[", "]"] : ["{", "}"];
    if (!parca.length) return a + b;
    if (girinti === null) return a + parca.join(", ") + b;
    const p = " ".repeat(girinti * (d + 1));
    return a + "\n" + parca.map((s) => p + s).join(",\n") + "\n" + " ".repeat(girinti * d) + b;
  };
  return yaz(v, 0);
}
const saniye = () => new Date(t).toISOString().slice(0, 19) + "+00:00";
const hex24 = () => randomUUID().replace(/-/g, "").slice(0, 24);

function emit(typ, data, dtMs = 5) {
  t += dtMs;
  events.push({ type: typ, data, id: randomUUID(), timestamp: new Date(t).toISOString() });
}

function rules(title, n) {
  return Array.from({ length: n }, (_, i) =>
    `- ${title} kuralı ${i + 1}: değişiklikleri küçük tut, mevcut stile uy, gerekmedikçe yeni bağımlılık ekleme.`).join("\n");
}

const skills = {
  "react-ui": "Projedeki React bileşen kütüphanesiyle arayüz yazma rehberi.",
  testing: "Vitest ile birim test yazma ve çalıştırma kuralları.",
  "api-client": "Backend API istemcisini kullanma ve hata yönetimi.",
  "git-workflow": "Dal, commit mesajı ve PR açma kuralları.",
  i18n: "Çeviri anahtarları ekleme ve dil dosyalarını güncelleme.",
};
// Skill'in nereden geldiği (Copilot 1.0.114+ `<location>` yazar: sdk, project, plugin, user)
const SKILL_KONUM = { "git-workflow": "plugin" };
const skillList = Object.entries(skills).map(([k, v]) =>
  `<skill>\n<name>${k}</name>\n<description>${v}</description>\n<location>${SKILL_KONUM[k] ?? "project"}</location>\n</skill>`).join("\n");
const SYSTEM = `You are an AI assistant using Copilot CLI. You help users with software engineering tasks.

<code_change_instructions>
${rules("Kod değişikliği", 40)}
</code_change_instructions>

<environment_limitations>
${rules("Ortam", 12)}
</environment_limitations>

<tools>
<bash>
${rules("bash tool'u", 60)}
</bash>
<view>
${rules("view tool'u", 10)}
</view>
<skill>
Skill'leri \`skill\` tool'uyla yükle. Yalnızca adı ve açıklaması aşağıda; içeriği gerektiğinde yüklenir.
</skill>
<available_skills>
${skillList}
${rules("Skill seçimi", 25)}
</available_skills>
${rules("Genel tool", 120)}
</tools>

<custom_instruction>
# GitHub Copilot Instructions
Bu bir demo todo uygulamasıdır (React + TypeScript + Vitest).
${rules("Proje", 150)}
</custom_instruction>

<custom_instruction>
# AGENTS.md
${rules("Agent", 45)}
</custom_instruction>

<editing_constraints>
${rules("Düzenleme", 15)}
</editing_constraints>
`;
const SYS_TOKENS = yuvarla(L(SYSTEM) / CHARS_PER_TOKEN);

function hook(htype, inp, output = null, dur = 3) {
  const hid = randomUUID();
  emit("hook.start", { hookInvocationId: hid, hookType: htype, input: { ...inp, cwd: CWD } }, 2);
  const end = { hookInvocationId: hid, hookType: htype, success: true };
  if (output) end.output = output;
  emit("hook.end", end, dur);
}

/** Ana modelin kullanım kaydı: önceki çağrının girdisi cache'te, yeni eklenen kısım cache'e yazılır. */
function kullanim(outTokens, reasoningTokens, finishReason, cache, dtMs) {
  const tin = SYS_TOKENS + TOOL_TOKENS + yuvarla(convChars / CHARS_PER_TOKEN);
  const read = cache ? Math.min(prevTin, tin - 3) : 0;
  const write = tin - read - 3;
  prevTin = tin;
  const counts = { input: 3, cache_read: read, cache_write: write, output: outTokens };
  const nano = Object.keys(counts).reduce((s, k) => s + counts[k] * PRICE[k], 0);
  totalNano += nano;
  emit("session.usage_record", { usage: {
    model: MODEL, inputTokens: tin, outputTokens: outTokens,
    cacheReadTokens: read, cacheWriteTokens: write, cacheTtlSeconds: 1800, reasoningTokens,
    toolTokenCount: TOOL_TOKENS, availableToolCount: TOOL_COUNT, maxPromptTokens: MAX_PROMPT,
    copilotUsage: { totalNanoAiu: nano, tokenDetails: Object.entries(counts).map(([k, v]) =>
      ({ tokenType: k, tokenCount: v, batchSize: 1_000_000, costPerBatch: PRICE[k] * 1_000_000, model: MODEL })) },
    finishReason } }, dtMs);
}

function llmCall(turn, content = "", toolRequests = [], { reasoning = "", outTokens = 60, thinkMs = 2800, cache = true } = {}) {
  emit("assistant.turn_start", { turnId: String(turn) }, 3);
  if (!events.some((e) => e.type === "session.tool_baseline")) {
    emit("session.tool_baseline", { model: MODEL, surface: "demo", tools:
      [...CORE_TOOLS.map((name) => ({ name, deferred: false })), ...DEFERRED_TOOLS.map((name) => ({ name, deferred: true }))] }, 0);
  }
  kullanim(outTokens, 40, toolRequests.length ? "tool_calls" : "stop", cache, thinkMs);
  const reqs = [];
  for (const [name, args] of toolRequests) {
    reqs.push({ toolCallId: "call_" + hex24(), name, arguments: args, type: "function" });
    convChars += L(json(args, { ascii: true }));
  }
  convChars += L(content);
  emit("assistant.message", { messageId: randomUUID(), content, toolRequests: reqs, reasoningText: reasoning, model: MODEL }, 2);
  return reqs;
}

function tool(req, result, { external = false, mcp = null, dur = 120, preMcp = true } = {}) {
  const cid = req.toolCallId, name = req.name;
  const start = { toolCallId: cid, toolName: name, arguments: req.arguments };
  if (mcp) Object.assign(start, { mcpServerName: mcp, mcpToolName: name.split(`${mcp}-`).slice(1).join(`${mcp}-`) || name, mcpTransport: "http" });
  emit("tool.execution_start", start, 2);
  hook("preToolUse", { toolCalls: [{ id: cid, name, args: req.arguments }] });
  if (mcp && preMcp) hook("preMcpToolCall", { serverName: mcp, toolName: start.mcpToolName }, null, 1);
  if (external) {
    emit("external_tool.requested", { toolCallId: cid, toolName: name, arguments: req.arguments }, 2);
    emit("external_tool.completed", {}, dur);
  } else tPad(dur);
  hook("postToolUse", { toolCallId: cid, toolName: name }, null, 1);
  emit("tool.execution_complete", { toolCallId: cid, success: true, result: { content: result } }, 2);
  convChars += L(result);
}

function tPad(ms) {
  t += ms;
}

function user(text, extra = "") {
  hook("userPromptSubmitted", { prompt: text }, extra ? { additionalContext: extra } : null);
  const tr = `<current_datetime>${saniye()}</current_datetime>\n\n${text}` + (extra ? `\n\n<system_reminder>\n${extra}\n</system_reminder>` : "");
  hook("userPromptTransformed", { prompt: text, transformedPrompt: tr });
  emit("user.message", { content: text, transformedContent: tr }, 3);
  convChars += L(tr);
}

function checkpoint(premiumIstek) {
  emit("session.usage_checkpoint", { totalNanoAiu: totalNano, totalPremiumRequests: premiumIstek,
    modelCacheState: [{ modelId: MODEL, cacheTtlSeconds: 1800 }] });
}

function stop() {
  hook("agentStop", { stopReason: "end_turn" });
  premium += 1; // premium istek prompt başına sayılır, LLM çağrısı başına değil
  checkpoint(premium);
}

// ── Oturum ────────────────────────────────────────────────────────────────
emit("session.start", { sessionId: "demo-session", copilotVersion: "1.0.114-demo", selectedModel: "auto", context: { cwd: CWD } }, 0);
hook("sessionStart", { source: "new" });
emit("session.auto_mode_resolved", { chosenModel: MODEL, selectionReason: "Demo: otomatik model seçimi." });
emit("system.message", { role: "system", content: SYSTEM });

// 1) merhaba
user("merhaba");
llmCall(0, "Merhaba! todo-app projesinde nasıl yardımcı olabilirim?", [], { outTokens: 22, thinkMs: 1600, cache: false });
emit("assistant.turn_end", { turnId: "0" });
stop();

// 2) testleri çalıştır
tPad(9000);
user("testleri çalıştır ve sonucu özetle");
emit("model.turn_started", { kind: "turn_started", model: "mini-classifier" });
emit("model.messages_snapshot", { kind: "messages_snapshot", messages: [
  { role: "system", content: "Task: Detect whether the CURRENT MESSAGE expresses frustration with an AI coding assistant. Answer yes or no." },
  { role: "user", content: "testleri çalıştır ve sonucu özetle" }, { role: "assistant", content: "no" }] });
emit("model.response", { kind: "response", response: "no" });
let r = llmCall(0, "", [["bash", { command: "npm test -- --run", description: "Run unit tests" }]],
  { reasoning: "Kullanıcı testleri istiyor. package.json'daki test betiğini tek seferlik modda çalıştırmalıyım.", outTokens: 70 });
tool(r[0], "> todo-app@1.0.0 test\n> vitest --run\n\n ✓ src/store.test.ts (6 tests) 12ms\n ✓ src/utils/date.test.ts (4 tests) 5ms\n ✗ src/components/TodoItem.test.tsx (3 tests | 1 failed)\n   × siler butonuna basınca onDelete çağrılır\n     → expected \"onDelete\" to be called 1 time, but got 0 times\n\n Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 12 passed (13)", { dur: 2400 });
emit("assistant.turn_end", { turnId: "0" });
r = llmCall(1, "", [["view", { path: "src/components/TodoItem.tsx" }]],
  { reasoning: "Başarısız test sil butonuyla ilgili. Bileşene bakıp nedenini bulmalıyım.", outTokens: 45 });
tool(r[0], "1 export function TodoItem({ todo, onToggle, onDelete }: Props) {\n2   return (\n3     <li>\n4       <input type=\"checkbox\" checked={todo.done} onChange={() => onToggle(todo.id)} />\n5       <span>{todo.title}</span>\n6       <button aria-label=\"Sil\">×</button>\n7     </li>\n8   );\n9 }", { dur: 30 });
emit("assistant.turn_end", { turnId: "1" });
llmCall(2, "Testler çalıştı: **13 testten 12'si geçti, 1'i başarısız.**\n\nBaşarısız olan: `TodoItem` → \"siler butonuna basınca onDelete çağrılır\". Nedeni: `TodoItem.tsx` satır 6'daki sil butonunda `onClick` yok, bu yüzden `onDelete` hiç çağrılmıyor.\n\nDüzeltme: `<button aria-label=\"Sil\" onClick={() => onDelete(todo.id)}>×</button>`. İstersen uygulayayım.", [],
  { reasoning: "Nedeni buldum: butonda onClick eksik. Özetleyip düzeltme önermeliyim.", outTokens: 190, thinkMs: 3400 });
emit("assistant.turn_end", { turnId: "2" });
stop();

// 3) skill + MCP
tPad(15000);
user("react-ui skill'ini kullanarak ui-docs MCP'sinden uygun bir onay diyaloğu bileşeni bul");
r = llmCall(0, "", [["skill", { skill: "react-ui" }]], { outTokens: 18, thinkMs: 2100 });
tool(r[0], 'Skill "react-ui" loaded successfully. Follow the instructions in the skill context.', { dur: 15 });
const SKILL_BODY = "# React UI\n\nBu projede arayüz bileşenleri `@demo/ui` kütüphanesinden gelir.\n\n## Kurallar\n" + rules("Bileşen", 30) + "\n\n## Bileşen arama\nBileşen belgelerini `ui-docs` MCP sunucusundaki `search-components` aracıyla ara. Sonuç çok büyükse `search` parametresiyle daralt.";
emit("skill.invoked", { name: "react-ui", path: `${CWD}/.github/skills/react-ui/SKILL.md`, content: SKILL_BODY }, 2);
convChars += L(SKILL_BODY);
emit("assistant.turn_end", { turnId: "0" });
r = llmCall(1, "", [["tool_search_tool", { query: "ui-docs MCP search components" }]],
  { reasoning: "Skill, ui-docs MCP'sindeki search-components tool'unu öneriyor. Önce tool'u bulmalıyım; henüz context'imde yok.", outTokens: 60, thinkMs: 2600 });
tool(r[0], '["ui-docs-search-components","ui-docs-get-component","ui-docs-get-example"]', { external: true, dur: 600 });
emit("assistant.turn_end", { turnId: "1" });
r = llmCall(2, "", [["ui-docs-search-components", {}]], { reasoning: "Aracı buldum. Önce tüm bileşenleri listeleyeyim.", outTokens: 30, thinkMs: 3100 });
tool(r[0], "Output too large to read at once (48.2 KB). Saved to: /tmp/copilot-tool-output-demo.txt\nConsider narrowing the request with the `search` parameter.", { mcp: "ui-docs", dur: 540 });
emit("assistant.turn_end", { turnId: "2" });
r = llmCall(3, "", [["ui-docs-search-components", { search: "confirm dialog" }]],
  { reasoning: "Sonuç çok büyük döndü. Skill'in dediği gibi search parametresiyle daraltmalıyım.", outTokens: 40, thinkMs: 2700 });
tool(r[0], json({ components: [
  { name: "ConfirmDialog", description: "Onay/iptal butonlu modal diyalog.", props: ["title", "message", "onConfirm", "onCancel", "danger"] },
  { name: "AlertDialog", description: "Tek butonlu bilgilendirme diyaloğu.", props: ["title", "message", "onClose"] }] }, { girinti: 2 }),
{ mcp: "ui-docs", dur: 210 });
emit("assistant.turn_end", { turnId: "3" });
llmCall(4, "`ui-docs` MCP'sinde aradım ve **`ConfirmDialog`** bileşenini buldum: onay/iptal butonlu modal, silme gibi işlemler için `danger` özelliği var.\n\n```tsx\n<ConfirmDialog title=\"Silinsin mi?\" message={todo.title} danger onConfirm={() => onDelete(todo.id)} onCancel={close} />\n```", [],
  { outTokens: 150, thinkMs: 2900 });
emit("assistant.turn_end", { turnId: "4" });
stop();

// 4) alt agent (arka planda). Olay sırası Copilot CLI 1.0.114 gerçek logundaki yapıyı taklit eder:
//    task aracı hemen döner → ana agent turunu bitirir → alt agent kendi bağlamıyla (başka modelde) çalışır
//    → bitince CLI bildirim gönderir, LLM'e sormadan read_agent çağırır ve ana agent için yeni tur açar.
const SUB_ID = "todo-audit", SUB_MODEL = "demo-flash", SUB_NAME = "todo-audit";
const SUB_SYSTEM = "You are a general-purpose sub-agent of Copilot CLI. Complete the task you are given and report back.\n\n" + rules("Subagent", 70);
let subConv = 0, subPrev = 0;
let taskId;

function subEmit(typ, data, dtMs = 5) {
  emit(typ, data, dtMs);
  events.at(-1).agentId = SUB_ID;
}

/** Alt agent'ın LLM çağrısı: ana konuşmayı görmez, kendi sistem prompt'u ve modeli var, önbelleği sıfırdan.
 * Alt agent'ın modeli cache'e yazma için ücret almaz (gerçek logdaki MAI Code 2 Flash gibi): yazma 0 görünür,
 * girdinin tamamı normal fiyattan ödenir, sonraki çağrı öncekinin başını cache'ten okur. */
function subLlm(turn, content = "", toolRequests = [], { outTokens = 80, thinkMs = 2400 } = {}) {
  subEmit("assistant.turn_start", { turnId: String(turn), parentToolCallId: taskId }, 3);
  const tin = yuvarla(L(SUB_SYSTEM) / CHARS_PER_TOKEN) + TOOL_TOKENS + yuvarla(subConv / CHARS_PER_TOKEN);
  const read = Math.floor(Math.min(subPrev, tin) / 128) * 128; // örnek: önceki girdinin başı, 128 token'lık parçalar hâlinde
  const write = 0;
  subPrev = tin;
  const counts = { input: tin - read, cache_read: read, cache_write: write, output: outTokens };
  const nano = Math.floor(Object.keys(counts).reduce((s, k) => s + counts[k] * SUB_PRICE[k], 0) / 4); // küçük model: daha ucuz
  totalNano += nano;
  subEmit("session.usage_record", { usage: {
    model: SUB_MODEL, inputTokens: tin, outputTokens: outTokens,
    cacheReadTokens: read, cacheWriteTokens: write, cacheTtlSeconds: 1800, reasoningTokens: 30,
    toolTokenCount: TOOL_TOKENS, availableToolCount: TOOL_COUNT, maxPromptTokens: SUB_MAX_PROMPT,
    copilotUsage: { totalNanoAiu: nano, tokenDetails: Object.entries(counts).map(([k, v]) =>
      ({ tokenType: k, tokenCount: v, batchSize: 1_000_000, costPerBatch: SUB_PRICE[k] * 250_000, model: SUB_MODEL })) },
    finishReason: toolRequests.length ? "tool_calls" : "stop" } }, thinkMs);
  const reqs = toolRequests.map(([name, args]) => ({ toolCallId: "call_" + hex24(), name, arguments: args, type: "function" }));
  subConv += L(content) + toolRequests.reduce((s, [, a]) => s + L(json(a, { ascii: true })), 0);
  subEmit("assistant.message", { messageId: randomUUID(), content, toolRequests: reqs, model: SUB_MODEL }, 2);
  return reqs;
}

tPad(20000);
user("TODO yorumlarını tarayıp bir rapor hazırlaması için bir subagent başlat");
const TASK = "src/ altındaki tüm TODO ve FIXME yorumlarını bul. Her biri için dosya, satır ve kısa açıklama ver; "
  + "önem sırasına göre grupla. Kod değiştirme, yalnızca rapor yaz.";
r = llmCall(0, "", [["task", { description: "TODO raporu", prompt: TASK, agent_type: "general-purpose", name: SUB_NAME, mode: "background" }]],
  { reasoning: "Kullanıcı işi bir subagent'a vermemi istiyor. Görevi tek başına anlaşılır yazmalıyım; subagent bu konuşmayı görmeyecek.",
    outTokens: 120, thinkMs: 3000 });
taskId = r[0].toolCallId;
emit("tool.execution_start", { toolCallId: taskId, toolName: "task", arguments: r[0].arguments }, 2);
hook("preToolUse", { toolCalls: [{ id: taskId, name: "task", args: r[0].arguments }] });
emit("subagent.started", { toolCallId: taskId, agentName: "general-purpose", agentDisplayName: SUB_NAME,
  agentDescription: "TODO raporu", model: MODEL, agentType: "general-purpose", executionMode: "background" }, 4);
events.at(-1).agentId = SUB_ID;
const STARTED = `Agent started in background with agent_id: ${SUB_ID}. You will be notified when it completes.`;
hook("postToolUse", { toolCallId: taskId, toolName: "task" }, null, 1);
emit("tool.execution_complete", { toolCallId: taskId, success: true, result: { content: STARTED } }, 2);
convChars += L(STARTED);
emit("assistant.turn_end", { turnId: "0" });

// Alt agent başlar (ana agent'ın 2. turuyla aynı anda)
emit("assistant.turn_start", { turnId: "1" }, 3);
subEmit("subagent.configured", { model: SUB_MODEL, contextTier: "default", multiTurn: false });
hook("subagentStart", { agentId: SUB_ID, agentType: "general-purpose", agentName: "general-purpose" });
const subTr = `<current_datetime>${saniye()}</current_datetime>\n\n${TASK}`;
subEmit("user.message", { content: TASK, transformedContent: subTr, source: `agent-${SUB_ID}`, parentAgentTaskId: taskId }, 3);
subEmit("system.message", { role: "system", content: SUB_SYSTEM });
subConv += L(subTr);
// Ana agent kısa bir yanıtla turu bitirir; alt agent arka planda çalışmaya devam eder
// (llmCall turn_start'ı kendisi yazdığı için bu tur elle kuruldu: turn_start alt agent olaylarından önce gelmeli)
kullanim(35, 10, "stop", true, 1500);
const WAIT = `\`${SUB_NAME}\` subagent'ını arka planda başlattım. Bitince sonucu özetleyeceğim.`;
emit("assistant.message", { messageId: randomUUID(), content: WAIT, toolRequests: [], model: MODEL }, 2);
convChars += L(WAIT);
emit("assistant.turn_end", { turnId: "1" });
hook("agentStop", { stopReason: "end_turn" });

// Alt agent'ın kendi döngüsü: bir araç, sonra rapor
r = subLlm(0, "", [["bash", { command: "grep -rn 'TODO\\|FIXME' src/", description: "Find TODO comments" }]], { outTokens: 60 });
const GREP = "src/store.ts:41:  // TODO: localStorage hatasını kullanıcıya göster\n"
  + "src/api/client.ts:17:  // FIXME: zaman aşımı sabit 30 sn, ayarlanabilir olmalı\n"
  + "src/components/TodoList.tsx:88:  // TODO: boş liste için ayrı bir görünüm\n"
  + "src/utils/date.ts:9:  // TODO: saat dilimi testleri eksik";
subEmit("tool.execution_start", { toolCallId: r[0].toolCallId, toolName: "bash", arguments: r[0].arguments }, 2);
hook("preToolUse", { toolCalls: [{ id: r[0].toolCallId, name: "bash", args: r[0].arguments }] });
events.at(-2).agentId = events.at(-1).agentId = SUB_ID;
tPad(400);
hook("postToolUse", { toolCallId: r[0].toolCallId, toolName: "bash" }, null, 1);
events.at(-2).agentId = events.at(-1).agentId = SUB_ID;
subEmit("tool.execution_complete", { toolCallId: r[0].toolCallId, success: true, result: { content: GREP } }, 2);
subConv += L(GREP);
subEmit("assistant.turn_end", { turnId: "0", parentToolCallId: taskId });
const REPORT = "## TODO raporu (4 kayıt)\n\n**Önemli**\n- `src/api/client.ts:17`: zaman aşımı sabit (FIXME)\n- `src/store.ts:41`: localStorage hatası kullanıcıya gösterilmiyor\n\n"
  + "**Sonra**\n- `src/utils/date.ts:9`: saat dilimi testleri eksik\n- `src/components/TodoList.tsx:88`: boş liste görünümü";
subLlm(1, REPORT, [], { outTokens: 160, thinkMs: 3200 });
subEmit("assistant.turn_end", { turnId: "1", parentToolCallId: taskId });
subEmit("subagent.completed", { toolCallId: taskId, agentName: "general-purpose", agentDisplayName: SUB_NAME,
  model: MODEL, firstDispatchedModel: SUB_MODEL, totalToolCalls: 1, durationMs: 6500 });
checkpoint(premium);
hook("subagentStop", { agentId: SUB_ID, agentName: "general-purpose", agentType: "general-purpose", stopReason: "end_turn" });

// CLI ana agent'ı kendisi uyandırır: bildirim + LLM'e sormadan read_agent
hook("userPromptSubmitted", { prompt: "" });
const NOTE = `<system_notification>Agent "${SUB_NAME}" (general-purpose) has completed. Use read_agent to get the result.</system_notification>`;
emit("system.notification", { content: NOTE, kind: { type: "agent_idle", agentId: SUB_ID, agentType: "general-purpose",
  displayName: SUB_NAME, description: "TODO raporu" } }, 4);
convChars += L(NOTE);
const ra = { toolCallId: randomUUID(), name: "read_agent", arguments: { agent_id: SUB_ID, since_turn: 0 } };
emit("assistant.message", { messageId: randomUUID(), content: "", toolRequests: [ra] }, 2);
emit("tool.execution_start", { toolCallId: ra.toolCallId, toolName: "read_agent", arguments: ra.arguments }, 2);
emit("tool.execution_complete", { toolCallId: ra.toolCallId, success: true, result: { content: REPORT } }, 3);
convChars += L(REPORT);
llmCall(0, "Subagent raporu bitirdi: **4 TODO/FIXME** var. En önemlisi `src/api/client.ts:17`'deki sabit zaman aşımı. "
  + "İstersen önce onu düzelteyim.", [], { outTokens: 70, thinkMs: 2200 });
emit("assistant.turn_end", { turnId: "0" });
hook("agentStop", { stopReason: "end_turn" });
checkpoint(premium + 1);

const out = join(dirname(fileURLToPath(import.meta.url)), "demo-events.jsonl");
writeFileSync(out, events.map((e) => json(e) + "\n").join(""), "utf8");
console.log(`${out} · ${events.length} olay`);
