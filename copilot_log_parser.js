/* Parser for the Copilot session log (events.jsonl): build() turns the events into the player's list of steps.
   Runs both in the browser (embedded in the player template) and in Node; no dependencies.

   Until December 2026 there was also a Python version, and this file produced exactly the same data.
   The helpers that imitate Python's behaviour date from then and stay because they decide the output:
   lengths are code point counts, rounding is half-to-even, JSON text uses ", " and ": " separators,
   `or_`/`truthy` treat an empty list or dict as false too. Change them and numbers and texts change;
   tests/smoke.test.mjs catches that against the stored expected output (examples/demo-expected.json).

   It writes no prose: every text shown in the UI is a message object, {k: "key", p: {parameters}}.
   The texts live in locales/<lang>.json; the template formats them when it shows them (numbers too).
   Content from the log (prompts, tool names, file contents) stays plain text.

   Careful: this file is embedded verbatim inside a <script> in the HTML; a script end tag or the start of
   an HTML comment must not appear anywhere in it (not even in comments). tests/smoke.test.mjs checks this. */
(function (root) {
  "use strict";

  let HOME = "";
  const MAX_TEXT = 4000;

  // ---------- Helpers that imitate Python's behaviour ----------

  /** A number written as "30000.0" in the log: a float in Python even when its value is whole, and printed as one. */
  class PyFloat extends Number {}
  const fl = (x) => (x instanceof PyFloat ? x.valueOf() : x);

  const own = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
  /** dict.get(k, d) */
  const g = (o, k, d = null) => (own(o, k) ? o[k] : d);
  const isDict = (x) => x !== null && typeof x === "object" && !Array.isArray(x) && !(x instanceof PyFloat);
  /** Python truthiness: an empty list or dict is false too. */
  function truthy(x) {
    if (x instanceof PyFloat) return x.valueOf() !== 0;
    if (x === null || x === undefined || x === false || x === 0 || x === "" || Number.isNaN(x)) return false;
    if (Array.isArray(x)) return x.length > 0;
    if (typeof x === "object") return Object.keys(x).length > 0;
    return true;
  }
  /** a or b */
  const or_ = (a, b) => (truthy(a) ? a : b);

  const SUR = /[\uD800-\uDFFF]/;
  /** len(str): number of code points */
  function L(s) {
    if (!SUR.test(s)) return s.length;
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) i++;
      }
      n++;
    }
    return n;
  }
  /** s[a:b] (by code point) */
  function slice(s, a, b) {
    if (!SUR.test(s)) return s.slice(a, b);
    return Array.from(s).slice(a, b).join("");
  }

  // The characters of str.isspace()
  function isSpace(c) {
    return (c >= 9 && c <= 13) || (c >= 0x1c && c <= 0x20) || c === 0x85 || c === 0xa0 || c === 0x1680 ||
      (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
  }
  function strip(s, chars) {
    const drop = chars === undefined ? isSpace : (c) => chars.indexOf(String.fromCharCode(c)) >= 0;
    let a = 0, b = s.length;
    while (a < b && drop(s.charCodeAt(a))) a++;
    while (b > a && drop(s.charCodeAt(b - 1))) b--;
    return s.slice(a, b);
  }
  function rstrip(s) {
    let b = s.length;
    while (b > 0 && isSpace(s.charCodeAt(b - 1))) b--;
    return s.slice(0, b);
  }
  /** str.splitlines() */
  function splitLines(s) {
    if (!s) return [];
    const p = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
    if (p[p.length - 1] === "") p.pop();
    return p;
  }

  /** round(x): rounds half to even */
  function round(x) {
    const f = Math.floor(x), d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }
  /** f"{x:.{b}f}": from the exact value, rounding half to even */
  function fixed(x, b) {
    const neg = x < 0 || Object.is(x, -0);
    const s = Math.abs(x).toFixed(Math.min(100, b + 60));
    const [ip, fp = ""] = s.split(".");
    let n = BigInt(ip + fp.slice(0, b));
    const rest = fp.slice(b);
    if (rest) {
      const first = rest[0], tail = rest.slice(1).replace(/0+$/, "");
      if (first > "5" || (first === "5" && (tail || n % 2n === 1n))) n += 1n;
    }
    const str = n.toString().padStart(b + 1, "0");
    return (neg ? "-" : "") + (b ? str.slice(0, -b) + "." + str.slice(-b) : str);
  }
  /** round(x, 2) */
  const roundN = (x, b) => Number(fixed(x, b));

  /** repr(float) */
  function floatRepr(v) {
    if (!Number.isFinite(v)) return v > 0 ? "inf" : v < 0 ? "-inf" : "nan";
    const [m, e] = v.toExponential().split("e");
    const exp = parseInt(e, 10);
    const neg = m.startsWith("-") ? "-" : "";
    const digits = m.replace("-", "").replace(".", "");
    if (exp >= -4 && exp < 16) {
      if (exp >= 0) {
        const ip = digits.slice(0, exp + 1).padEnd(exp + 1, "0");
        return neg + ip + "." + (digits.slice(exp + 1) || "0");
      }
      return neg + "0." + "0".repeat(-exp - 1) + digits;
    }
    const mant = digits[0] + (digits.length > 1 ? "." + digits.slice(1) : "");
    const ab = Math.abs(exp);
    return neg + mant + "e" + (exp < 0 ? "-" : "+") + (ab < 10 ? "0" + ab : String(ab));
  }
  /** Number → text as Python writes it (whole numbers from JSON count as int) */
  function numberText(v) {
    if (Number.isInteger(v)) return Math.abs(v) < 1e16 ? String(v) : BigInt(v).toString();
    return floatRepr(v);
  }
  /** str(v) */
  function S(v) {
    if (v === null || v === undefined) return "None";
    if (typeof v === "boolean") return v ? "True" : "False";
    if (typeof v === "number") return numberText(v);
    if (v instanceof PyFloat) return floatRepr(v.valueOf());
    if (typeof v === "string") return v;
    return pyJson(v);
  }
  /** json.dumps(x, ensure_ascii=False[, indent]) */
  function pyJson(x, indent) {
    const ind = indent !== undefined && indent !== null;
    function write(v, d) {
      if (v === null || v === undefined) return "null";
      if (typeof v === "boolean") return v ? "true" : "false";
      if (typeof v === "number") return Number.isFinite(v) ? numberText(v) : v > 0 ? "Infinity" : v < 0 ? "-Infinity" : "NaN";
      if (v instanceof PyFloat) return Number.isFinite(v.valueOf()) ? floatRepr(v.valueOf()) : write(v.valueOf(), d);
      if (typeof v === "string") return JSON.stringify(v);
      if (Array.isArray(v)) {
        if (!v.length) return "[]";
        if (!ind) return "[" + v.map((a) => write(a, d)).join(", ") + "]";
        const p = " ".repeat(indent * (d + 1));
        return "[\n" + v.map((a) => p + write(a, d + 1)).join(",\n") + "\n" + " ".repeat(indent * d) + "]";
      }
      const ks = Object.keys(v);
      if (!ks.length) return "{}";
      if (!ind) return "{" + ks.map((k) => JSON.stringify(k) + ": " + write(v[k], d)).join(", ") + "}";
      const p = " ".repeat(indent * (d + 1));
      return "{\n" + ks.map((k) => p + JSON.stringify(k) + ": " + write(v[k], d + 1)).join(",\n") + "\n" + " ".repeat(indent * d) + "}";
    }
    return write(x, 0);
  }

  /** os.path.relpath (for absolute paths) */
  function relPath(path, base) {
    const back = path.indexOf("\\") >= 0 && path.indexOf("/") < 0;
    const parts = (s) => s.split(back ? /[\\/]/ : "/").filter((x) => x && x !== ".");
    const a = parts(path), b = parts(base);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    const out = [...Array(b.length - i).fill(".."), ...a.slice(i)];
    return out.length ? out.join(back ? "\\" : "/") : ".";
  }

  /** Message object: k = key in locales/<lang>.json, p = parameters (number, plain text, message object or a list of these) */
  const M = (k, p) => (p === undefined ? { k } : { k, p });

  // ---------- Reading events and splitting them into prompts ----------

  /** Replace the home folder with ~ and hide temporary file paths. */
  function clean(text) {
    if (typeof text !== "string") text = pyJson(text);
    if (HOME) {
      text = text.split(HOME).join("~");
      // A Windows path also appears inside JSON with its backslashes doubled
      if (HOME.indexOf("\\") >= 0) text = text.split(HOME.split("\\").join("\\\\")).join("~");
    }
    return text.replace(/\/var\/folders\/[^\s"]+/g, "<temp file>");
  }

  /** The first meaningful line of a text (cut to limit characters) and how many lines are left. */
  function firstLine(text, limit) {
    text = strip(clean(text));
    const lines = splitLines(text).map((l) => strip(l)).filter((l) => l);
    let first = lines.length ? lines[0] : "";
    first = first.replace(/\*\*(.+?)\*\*/g, (_, a) => a);
    if (L(first) > limit) first = rstrip(slice(first, 0, limit - 1)) + "…";
    return [first, Math.max(lines.length - 1, 0)];
  }
  /** Takes the first meaningful line of a text, cut to limit characters; if there are more lines, returns a message that adds their count. */
  function shorten(text, limit) {
    const [first, n] = firstLine(text, limit);
    return n ? M("content.moreLines", { text: first, n }) : first;
  }

  // Turns numbers that have a fraction or exponent but a whole value into PyFloat (when JSON.parse can give the
  // source text: Node 21+, Chromium 114+, Firefox 135+; a browser that can't shows "30000" instead of "30000.0").
  function revive(k, v, ctx) {
    if (typeof v === "number" && Number.isInteger(v) && ctx && typeof ctx.source === "string" && /[.eE]/.test(ctx.source)) return new PyFloat(v);
    return v;
  }

  // ---------- Masking likely secrets ----------

  /** Keys and tokens that may sit in tool output or in a prompt: [pattern, shortest match, longest match, kept before, kept after]
      (0 = no limit). A match outside the limits is left alone. The patterns use no counted repetition and no word boundary
      on purpose: replay.sh (awk) and replay.ps1 carry the same table and must mask exactly the same text, because the page
      built by the plugin embeds the raw log. If you change a row, change it in all three; the smoke test compares
      this function with replay.sh. Only well-known formats are listed; this is not a guarantee that a page is safe to share. */
  const SECRET_ROWS = [
    ["-----BEGIN [A-Z ]*PRIVATE KEY-----[^\"]*-----END [A-Z ]*PRIVATE KEY-----", 0, 0, "", ""],
    ["gh[pousr]_[A-Za-z0-9]+", 40, 0, "", ""],
    ["github_pat_[A-Za-z0-9_]+", 40, 0, "", ""],
    ["sk-(ant|proj|svcacct)-[A-Za-z0-9_-]+", 30, 0, "", ""],
    ["sk-[A-Za-z0-9]+", 35, 0, "", ""],
    ["(AKIA|ASIA)[0-9A-Z]+", 20, 20, "", ""],
    ["AIza[0-9A-Za-z_-]+", 39, 39, "", ""],
    ["xox[abprs]-[A-Za-z0-9-]+", 24, 0, "", ""],
    ["eyJ[A-Za-z0-9_-]+[.]eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+", 40, 0, "", ""],
    ["://[^/ :@\"\\\\]+:[^/ :@\"\\\\]+@", 0, 0, "://", "@"],
  ];
  const SECRETS = SECRET_ROWS.map(([re, min, max, pre, post]) => [new RegExp(re, "g"), min, max, pre, post]);
  const MASK = "[REDACTED]";

  /** redact: replaces likely secrets in a raw log line with [REDACTED]. `count.n` (optional) is raised per replacement. */
  function redact(text, count) {
    for (const [re, min, max, pre, post] of SECRETS) {
      text = text.replace(re, (m) => {
        if ((min && m.length < min) || (max && m.length > max)) return m;
        if (count) count.n++;
        return pre + MASK + post;
      });
    }
    return text;
  }

  /** read: events.jsonl text → list of events (broken lines are skipped). Likely secrets are masked first (options.redact === false keeps them);
      the number of masked places is in the `redacted` property of the returned list. */
  function read(text, options) {
    const events = [];
    const count = { n: 0 }, mask = !(options && options.redact === false);
    for (let line of String(text).replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
      line = strip(line);
      if (!line) continue;
      if (mask) line = redact(line, count);
      try {
        const e = JSON.parse(line, revive);
        if (isDict(e)) events.push(e);
      } catch (_) { /* partial or broken line */ }
    }
    events.redacted = count.n;
    return events;
  }

  // What the harness writes between two prompts, before the user.message it belongs to. A log without an agentStop hook has
  // no event that closes a prompt, so these are taken back from the earlier prompt when the next message arrives.
  const OPENERS = new Set(["instruction.update", "system.message", "session.auto_mode_resolved", "session.tool_baseline", "session.info",
    "session.mode_changed", "session.mode_notice_delivered", "session.binary_asset", "session.context_changed", "session.model_change",
    "session.start", "session.resume", "session.permissions_changed", "session.schedule_created", "subagent.selected", "subagent.deselected",
    "tool.user_requested"]);
  const isPromptHook = (e) => (e.type === "hook.start" || e.type === "hook.end") && ["userPromptSubmitted", "userPromptTransformed"].includes(g(e.data, "hookType"));
  const isUserTool = (e) => e.type === "tool.execution_complete" && truthy(g(e.data, "isUserRequested"));
  const isRewind = (e) => e.type === "session.info" && g(e.data, "infoType") === "rewind";
  /** A message the harness writes to keep autopilot going: part of the same request, not a new prompt */
  const isContinuation = (e) => e.type === "user.message" && !truthy(g(e, "agentId")) && g(e.data, "source") === "autopilot";

  /** splitPrompts: splits the events into user prompts. */
  function splitPrompts(events) {
    const prompts = [];
    let current = null, pending = [];
    const owner = new Map();
    // A message sent while the agent works ("steering") is written inside a turn that has already started: the turn is
    // the new prompt's if the LLM's answer comes after the message.
    const answered = new Set();
    let waiting = null;
    for (const e of events) {
      if (truthy(g(e, "agentId"))) continue;
      if (e.type === "user.message") waiting = e;
      else if (e.type === "assistant.turn_start" || e.type === "assistant.turn_end") waiting = null;
      else if (waiting && (e.type === "session.usage_record" || e.type === "assistant.message")) { answered.add(waiting); waiting = null; }
    }
    function takeOpeners(from, message) {
      const taken = [];
      for (let i = from.length - 1; i >= 0; i--) {
        const e = from[i];
        if (truthy(g(e, "agentId")) || e.type === "system.notification") continue;
        const turn = e.type === "assistant.turn_start" && answered.has(message);
        if (!turn && !OPENERS.has(e.type) && !isPromptHook(e) && !isUserTool(e)) break;
        taken.unshift(e);
        from.splice(i, 1);
        if (turn) break;
      }
      return taken;
    }
    let busy = false; // the main agent is in the middle of a request: its last turn asked for a tool, or is still open
    for (const e of events) {
      const t = e.type;
      const aid = g(e, "agentId");
      if (truthy(aid)) {
        if (t === "subagent.started" && current !== null) owner.set(aid, current);
        const target = owner.get(aid) || current || (prompts.length ? prompts[prompts.length - 1] : null);
        if (target === null) pending.push(e);
        else target.events.push(e);
        continue;
      }
      if (t === "user.message" || t === "assistant.turn_start") busy = true;
      else if (t === "assistant.message") busy = or_(g(e.data, "toolRequests"), []).length > 0;
      if (isContinuation(e) && prompts.length) {
        current = current || prompts[prompts.length - 1];
        current.events.push(...pending, e);
        pending = [];
        continue;
      }
      if (t === "user.message") {
        const opening = current === null ? pending : takeOpeners(current.events, e);
        current = { user: e, events: opening.concat([e]) };
        prompts.push(current);
        pending = [];
        continue;
      }
      if (isRewind(e)) {
        // The turns the user went back over are gone from the log, but the hook of the prompt that opened them is left
        const at = current === null ? pending : current.events;
        while (at.length && isPromptHook(at[at.length - 1])) at.pop();
      }
      if (t === "session.warning" && current === null && prompts.length) {
        prompts[prompts.length - 1].events.push(e); // about the work that just ended (e.g. autopilot's limit)
        continue;
      }
      if (t === "system.notification") {
        const sid = g(or_(g(or_(g(e, "data"), {}), "kind"), {}), "agentId");
        // While another prompt is being worked on the notification joins that work; otherwise it wakes the agent for its own
        if (owner.has(sid) && !(current !== null && busy)) {
          current = owner.get(sid);
          current.events.push(...pending);
          pending = [];
        } else if (current === null && prompts.length) {
          // The agent had ended its turn; something it left running (a background shell command) finished and wakes it
          current = prompts[prompts.length - 1];
          current.events.push(...pending);
          pending = [];
        }
      }
      if (current === null) {
        pending.push(e);
        continue;
      }
      current.events.push(e);
      if (t === "hook.end" && g(e.data, "hookType") === "agentStop") current = null;
    }
    return prompts;
  }

  // System prompt sections whose names are translated (locales: system.section.<tag>)
  const SECTION_NAMES = new Set(["tools", "code_change_instructions", "environment_limitations", "file_folder_and_symbol_links",
    "editing_constraints", "autonomy_and_persistence", "prohibited_actions"]);
  const SECTION_FILES = { "GitHub Copilot Instructions": "copilot-instructions.md" };

  // Skill locations (locales: system.location.<location>)
  const LOCATIONS = new Set(["project", "user", "plugin", "sdk"]);

  /** skillGroups: splits the skill list by its `<location>` tag. */
  function skillGroups(block) {
    const skills = block.match(/<skill>[\s\S]*?<\/skill>/g) || [];
    if (!skills.length || !skills.some((x) => x.includes("<location>")))
      return [[M("system.skillList", { n: skills.length }), L(block)]];
    const groups = new Map();
    for (const x of skills) {
      const m = /<location>\s*([\s\S]*?)\s*<\/location>/.exec(x);
      const k = m ? m[1] : "";
      const [n, c] = groups.get(k) || [0, 0];
      groups.set(k, [n + 1, c + L(x)]);
    }
    let rest = L(block);
    for (const [, c] of groups.values()) rest -= c;
    const other = block.replace(/<skill>[\s\S]*?<\/skill>|<\/?available_skills>/g, "");
    const extra = [];
    if (strip(other)) extra.push([M("system.skillListOther"), rest]);
    else {
      let biggest = null;
      for (const [k, [, c]] of groups) if (biggest === null || c > groups.get(biggest)[1]) biggest = k;
      const [n, c] = groups.get(biggest);
      groups.set(biggest, [n, c + rest]);
    }
    const result = [];
    for (const [k, [n, c]] of groups) {
      const location = LOCATIONS.has(k) ? M("system.location." + k) : k || M("system.location.none");
      result.push([M("system.skillListGroup", { location, n }), c]);
    }
    return result.concat(extra);
  }

  /** Splits the system prompt into its top-level XML sections: [[name, characters], ...] */
  function systemSections(content) {
    const parts = [];
    let pos = 0;
    const re = /^<([a-zA-Z_]+)(?:\s[^>]*)?>/gm;
    let m;
    while ((m = re.exec(content))) {
      if (m.index < pos) continue;
      const tag = m[1];
      const mEnd = m.index + m[0].length;
      let end = content.indexOf("</" + tag + ">", mEnd);
      if (end < 0) continue;
      end += tag.length + 3;
      const body = content.slice(mEnd, end);
      let name = tag;
      if (tag === "custom_instruction") {
        const b = strip(body);
        name = b ? strip(strip(splitLines(b)[0], "# ")) : tag;
      }
      let size = L(content.slice(m.index, end));
      const sk = /<available_skills>[\s\S]*?<\/available_skills>/.exec(body);
      if (sk) {
        parts.push(...skillGroups(sk[0]));
        size -= L(sk[0]);
      }
      parts.push([SECTION_NAMES.has(name) ? M("system.section." + name) : own(SECTION_FILES, name) ? SECTION_FILES[name] : name, size]);
      pos = end;
    }
    const covered = parts.reduce((t, p) => t + p[1], 0);
    const total = L(content);
    if (total - covered > 0) parts.push([M("system.otherText"), total - covered]);
    return parts;
  }

  // ---------- Building the steps (build) ----------

  /** A name used as a label: a message object as is, a value from the log as text */
  const nameOf = (x) => (isDict(x) && typeof x.k === "string" ? x : S(x));

  /** "error 400", or "error" when there is no code */
  function errorLabel(hd) {
    const code = strip(S(g(hd, "statusCode", "")));
    return code ? M("error.labelCode", { code }) : M("error.label");
  }

  function cut(text, n = MAX_TEXT) {
    text = clean(or_(text, ""));
    const len = L(text);
    return len <= n ? text : M("content.truncated", { text: slice(text, 0, n), n: len - n });
  }

  const argsStr = (a) => (typeof a === "string" ? a : pyJson(a === undefined ? null : a, 2));

  // Known token types (locales: cost.tokenType.<type>)
  const TOKEN_TYPES = new Set(["input", "cache_read", "cache_write", "output"]);

  /** The cost of one LLM call (copilotUsage): per token type the count, unit price and amount (nanoAIU). */
  function cost(u) {
    const cu = or_(g(u, "copilotUsage"), {});
    if (g(cu, "totalNanoAiu") === null) return null;
    const rows = [];
    for (const d of or_(g(cu, "tokenDetails"), [])) {
      const unit = g(d, "costPerBatch", 0) / Math.max(g(d, "batchSize", 1), 1);
      const tt = g(d, "tokenType");
      rows.push({ type: tt, label: TOKEN_TYPES.has(tt) ? M("cost.tokenType." + tt) : tt, token: g(d, "tokenCount", 0), unit, amount: g(d, "tokenCount", 0) * unit });
    }
    return { total: cu.totalNanoAiu, rows };
  }

  /** Tools whose `path` argument is a file they read or write (apply_patch names its files in the patch text) */
  const FILE_TOOLS = new Set(["view", "edit", "create", "str_replace_editor"]);
  const KNOWN_EVENTS = new Set([
    "user.message", "assistant.turn_start", "assistant.turn_end", "assistant.message",
    "tool.execution_start", "tool.execution_complete", "external_tool.requested", "external_tool.completed",
    "hook.start", "hook.end", "skill.invoked", "skill.invoked_ref", "subagent.started", "subagent.completed", "human_response.recorded",
    "session.usage_record", "session.usage_checkpoint", "system.message", "session.auto_mode_resolved",
    "subagent.failed", "session.error", "system.notification",
    "session.start", "session.resume", "session.shutdown", "session.permissions_changed",
    "instruction.update", "skill.context_delivered_ref", "subagent.deselected",
    "session.tool_baseline", "session.info",
    "subagent.configured", "subagent.selected", "session.model_change",
    "session.compaction_start", "session.compaction_complete", "session.context_changed",
    "permission.requested", "permission.completed",
    "abort", "session.binary_asset", "session.mode_changed", "session.mode_notice_delivered",
    "session.task_complete", "session.warning", "session.schedule_created", "session.schedule_cancelled", "tool.user_requested",
  ]);
  // Image types a browser can draw; anything else in the log is only named
  const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
  const MAX_IMAGE = 4_000_000; // base64 characters; a bigger image would make the page too heavy
  const KNOWN_PREFIXES = ["model."];

  function encryptedReasoning(d) {
    if (truthy(g(d, "encryptedContent"))) return true;
    const rb = g(d, "reasoningBlocks");
    return isDict(rb) && or_(g(rb, "blocks"), []).some((b) => isDict(b) && truthy(g(b, "encrypted_content")));
  }

  /** Makes the estimated token total of the messages equal the measured conversation total. Returns "gap", "scaled" or null. */
  function scaleTo(items, target, encrypted = 0) {
    const images = items.filter((it) => it.image).length;
    const total = items.reduce((t, it) => t + it.token, 0);
    if (target <= 0 || total <= 0) return null;
    if (total <= target) {
      if (target > total) {
        items.push({ role: "hidden", title: M("context.hidden.title"), text: M("context.hidden.text", { encrypted, images }), token: target - total, new: false });
      }
      return "gap";
    }
    const raw = items.map((it) => (it.token * target) / total);
    const floor = raw.map((x) => Math.trunc(x));
    const left = target - floor.reduce((t, x) => t + x, 0);
    const order = items.map((_, j) => j).sort((a, b) => (raw[b] - floor[b]) - (raw[a] - floor[a]));
    for (const j of order.slice(0, Math.max(left, 0))) floor[j] += 1;
    items.forEach((it, j) => { it.estimate = it.token; it.token = floor[j]; });
    return "scaled";
  }

  const CREDIT_USD = 0.01;

  // Hook types that have a description (locales: hook.desc.<type>)
  const HOOK_DESCRIPTIONS = new Set(["sessionStart", "userPromptSubmitted", "userPromptTransformed", "preToolUse", "postToolUse",
    "postToolUseFailure", "preMcpToolCall", "agentStop", "subagentStart", "subagentStop", "errorOccurred"]);

  // Where a subagent's model was chosen from (locales: subagent.modelSource.<source>)
  const MODEL_SOURCES = new Set(["agent_definition_default", "session_inheritance"]);
  const modelSource = (mss) => (MODEL_SOURCES.has(mss) ? M("subagent.modelSource." + mss) : null);

  /** The side model's price, from model.turn_started.modelInfo.billing.token_prices (values as in the log). */
  function sidePrice(ts) {
    const tp = g(or_(g(or_(g(or_(g(ts, "modelInfo"), {}), "billing"), {}), "token_prices"), {}), "default");
    if (!isDict(tp)) return [];
    const names = ["input_price", "output_price", "cache_read_price", "cache_write_price"];
    // The price becomes a parameter as written in the log (like 30000.0); the template writes the decimal separator for the language
    const value = (v) => (typeof v === "number" || v instanceof PyFloat ? M("common.number", { n: S(v) }) : S(v));
    const rows = names.filter((k) => own(tp, k)).map((k) => [M("side.price." + k), value(g(tp, k))]);
    if (!rows.length) return [];
    if (names.filter((k) => own(tp, k)).every((k) => fl(g(tp, k)) === 0 || g(tp, k) === false)) {
      rows.push([M("side.price.result"), M("side.price.allZero")]);
    }
    return [{ kind: "summary", label: M("side.price.title"), rows }];
  }

  /** An agent's LLM turns: [[turn_start, [messages], turn_end|null], ...] */
  function turns(evs) {
    const out = [];
    for (const e of evs) {
      if (e.type === "assistant.turn_start") out.push([e, [], null]);
      else if (e.type === "assistant.message" && out.length && out[out.length - 1][2] === null) out[out.length - 1][1].push(e);
      else if (e.type === "assistant.turn_end" && out.length && out[out.length - 1][2] === null) out[out.length - 1][2] = e;
    }
    return out;
  }

  /**
   * The usage record of each LLM turn, null where the log has none (a call the user stopped or that failed).
   * Paired by place in the log, not by order: one missing record would shift every later call's numbers.
   */
  function turnUsage(turnList, usage, I) {
    return turnList.map(([ts], i) => {
      const from = I(ts), to = i + 1 < turnList.length ? I(turnList[i + 1][0]) : Infinity;
      return usage.find((e) => I(e) > from && I(e) < to) || null;
    });
  }

  /** Merges a turn's messages into one reply: [tool requests, last text, reasoning summaries] */
  function merged(msgs) {
    const reqs = [];
    for (const m of msgs) reqs.push(...or_(g(m.data, "toolRequests"), []));
    let text = "";
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (truthy(g(msgs[i].data, "content"))) { text = msgs[i].data.content; break; }
    }
    const reasoning = msgs.filter((m) => truthy(g(m.data, "reasoningText"))).map((m) => m.data.reasoningText).join("\n\n");
    return [reqs, text, reasoning];
  }

  function build(events, monthlyCredits = null, options = {}) {
    if (options && typeof options.home === "string") HOME = options.home;
    // The client that ran the harness (workspace.yaml next to the log: client_name). It isn't in the events,
    // so whoever calls build() passes it; without it the page says Copilot CLI.
    const client = options && typeof options.client === "string" && options.client ? options.client : null;
    const prompts = splitPrompts(events);
    const idx = new Map();
    events.forEach((e, i) => idx.set(e, i));
    const I = (e) => idx.get(e);
    const mainAll = events.filter((e) => !truthy(g(e, "agentId")));
    const usageAll = mainAll.filter((e) => e.type === "session.usage_record");
    const toolBaselines = mainAll.filter((e) => e.type === "session.tool_baseline").map((e) => [I(e), e.data]);

    function toolList(pos) {
      let d = null;
      for (let j = toolBaselines.length - 1; j >= 0; j--) {
        if (toolBaselines[j][0] < pos) { d = toolBaselines[j][1]; break; }
      }
      if (!truthy(d)) return null;
      const tl = or_(g(d, "tools"), []);
      return { loaded: tl.filter((t) => !truthy(g(t, "deferred"))).map((t) => t.name), deferred: tl.filter((t) => truthy(g(t, "deferred"))).map((t) => t.name) };
    }

    const sm = mainAll.find((e) => e.type === "system.message") || null;
    const smText = sm ? g(sm.data, "content", "") || "" : "";
    const first = usageAll.length ? usageAll[0].data.usage : {};
    const fu = mainAll.find((e) => e.type === "user.message");
    const firstUser = fu ? g(fu.data, "transformedContent", "") || "" : "";
    const sysTokRaw = g(first, "inputTokens", 0) - g(first, "toolTokenCount", 0);
    const ratio = smText ? (L(smText) + L(firstUser)) / Math.max(sysTokRaw, 1) : 4.0;
    const tok = (chars) => round(chars / ratio);
    const sections = (txt, tk) => (txt ? systemSections(txt).sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ name: n, token: tk(c) })) : []);
    // The harness writes the system prompt again when it changes (another model, plan mode…): each call gets the latest
    // one before it. Only the first one's size is measured (nothing else is in that call); a later one is estimated
    // from its length with the same ratio.
    const systemByText = new Map();
    const systemMsgs = mainAll.filter((e) => e.type === "system.message").map((e) => [I(e), g(e.data, "content", "") || ""]);
    function systemAt(pos) {
      let text = smText;
      for (const [i, c] of systemMsgs) if (i < pos) text = c;
      if (!systemByText.has(text)) {
        const secs = sections(text, tok);
        systemByText.set(text, { text, sections: secs, token: secs.reduce((t, x) => t + x.token, 0), estimated: text !== smText });
      }
      return systemByText.get(text);
    }

    const autoChoices = events.filter((e) => e.type === "session.auto_mode_resolved");
    const model = autoChoices.length ? g(autoChoices[0].data, "chosenModel") : "LLM";
    // The model of a call without a usage record: the latest automatic choice before it, by the name the usage records give it
    const modelNames = new Map();
    for (const e of events) {
      if (e.type !== "session.usage_record") continue;
      const u = or_(g(e.data, "usage"), {});
      if (truthy(g(u, "model")) && truthy(g(u, "modelDisplayName"))) modelNames.set(u.model, u.modelDisplayName);
    }
    function chosenModel(pos) {
      let m = null;
      for (const e of autoChoices) if (!truthy(g(e, "agentId")) && (m === null || I(e) < pos)) m = g(e.data, "chosenModel");
      return modelNames.get(m) || m;
    }
    let cwd = "";
    for (const e of events) {
      if (e.type === "session.start" || e.type === "session.resume") {
        const ctx = or_(g(e.data, "context"), {});
        cwd = g(ctx, "cwd", cwd);
      }
    }

    // Tool calls the harness adds by itself (after a notification, outside an LLM turn)
    const synthetic = new Set();
    let open = false, notified = false, answeredTurn = false;
    const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    for (const e of mainAll) {
      const t = e.type;
      if (t === "assistant.turn_start") { open = true; notified = answeredTurn = false; }
      else if (t === "assistant.turn_end") open = false;
      else if (t === "system.notification") notified = true;
      else if (t === "session.usage_record") answeredTurn = true;
      else if (t === "assistant.message" && notified) {
        // Inside a turn it comes before the LLM's answer, and the harness gives its own calls a UUID as their id
        const reqs = or_(g(e.data, "toolRequests"), []);
        if (!open || (!answeredTurn && reqs.length && reqs.every((r) => UUID.test(String(g(r, "toolCallId")))))) synthetic.add(e);
      }
    }
    // When each main call was sent: just before the LLM's answer. A message sent while the agent works, a notification
    // and the harness's own calls can come after the turn's start and still be in that call.
    const allTurns = turns(mainAll).map(([ts, msgs, tend]) => [ts, msgs.filter((m) => !synthetic.has(m)), tend]);
    const usageOfAll = turnUsage(allTurns, usageAll, I);
    const sentAt = new Map(), sentBefore = new Map();
    let previousSent = -1;
    allTurns.forEach(([ts, msgs, tend], i) => {
      const answer = [usageOfAll[i], msgs[0]].filter(truthy).map(I);
      const at = answer.length ? Math.min(...answer) : tend ? I(tend) : I(ts);
      sentAt.set(ts, at);
      sentBefore.set(ts, previousSent);
      previousSent = at;
    });

    const execName = new Map();
    for (const e of events) if (e.type === "tool.execution_start") execName.set(e.data.toolCallId, g(e.data, "toolName"));
    const execNameOf = (id) => (execName.has(id) ? execName.get(id) : "tool");

    // When the same skill is loaded a second time the log doesn't write its content again (skill.invoked_ref: only
    // contentId and contentLength). The content is taken from the earlier skill.invoked with the same name and length.
    const skillContent = new Map();
    for (const e of events) {
      if (e.type === "skill.invoked") {
        const c = g(e.data, "content", "") || "";
        const key = S(g(e.data, "name")) + "\u0000" + L(c);
        if (!skillContent.has(key)) skillContent.set(key, c);
      }
    }

    // Images are written once, as base64 (session.binary_asset); messages and tool results point to them with assetId
    const assets = new Map();
    for (const e of events) if (e.type === "session.binary_asset" && truthy(g(e.data, "assetId"))) assets.set(e.data.assetId, e.data);
    const baseName = (path) => String(path).split(/[\\/]/).pop();
    const listOf = (x) => (Array.isArray(x) ? x.filter(isDict) : []);
    const attachmentsOf = (d) => listOf(g(d, "attachments"));
    const imagesOf = (d) => listOf(g(or_(g(d, "result"), {}), "binaryResultsForLlm")).filter((b) => g(b, "type") === "image");
    const isImage = (a) => String(g(a, "mimeType") || "").startsWith("image/");
    const attachmentName = (a) => S(or_(g(a, "displayName"), or_(g(a, "path") && baseName(a.path), or_(g(a, "type"), "?"))));
    const imageInfo = (a) => M("attachment.image", { mime: S(g(a, "mimeType", "?")), kb: fl(or_(g(a, "byteLength"), 0)) / 1024 });
    /** What the LLM gets for a file named with @: the log's own line (path and size), not the file's content */
    const attachmentValue = (a) => (isImage(a) ? imageInfo(a)
      : truthy(g(a, "taggedFilesEntry")) ? clean(a.taggedFilesEntry)
      // A document sent as it is (a PDF): its content is in the log as session.binary_asset
      : truthy(g(a, "assetId")) && truthy(g(a, "mimeType")) ? M("attachment.file", { mime: S(a.mimeType), kb: Math.max(1, fl(or_(g(a, "byteLength"), 0)) / 1024) })
      : S(or_(g(a, "path") && clean(a.path), g(a, "type", "?"))));
    function imageBlock(a, name) {
      const as = assets.get(g(a, "assetId")), mime = as ? g(as, "mimeType") : null, data = as ? g(as, "data") : null;
      const ok = IMAGE_TYPES.has(mime) && typeof data === "string" && data.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(data);
      return { kind: "image", label: name, info: imageInfo(a), src: ok ? `data:${mime};base64,${data}` : null };
    }

    const userTools = new Map(); // `!command`: toolCallId → tool.user_requested
    for (const e of events) if (e.type === "tool.user_requested") userTools.set(g(e.data, "toolCallId"), e.data);
    const userCommand = (d) => S(or_(g(or_(g(userTools.get(g(d, "toolCallId")), "arguments"), {}), "command"), or_(g(userTools.get(g(d, "toolCallId")), "toolName"), "?")));
    /** What a tool gave back: a failed one has no result, only the error's message */
    const toolText = (d) => g(or_(g(d, "result"), {}), "content", "") || g(or_(g(d, "error"), {}), "message", "") || "";

    function conversation(evs_, tk) {
      const conv = [];
      for (const e of evs_) {
        const d = g(e, "data", {}), t = e.type;
        const i = I(e);
        if (t === "user.message") {
          conv.push([i, {
            role: "user", title: M(truthy(g(e, "agentId")) ? "context.msg.task" : isContinuation(e) ? "context.msg.continuation" : "context.msg.user"),
            text: cut(g(d, "content", "") || g(d, "transformedContent", "")), full: cut(g(d, "transformedContent", "")),
            token: tk(L(or_(g(d, "transformedContent", ""), g(d, "content", "")) || "")),
          }]);
          for (const a of attachmentsOf(d)) {
            const entry = g(a, "taggedFilesEntry");
            conv.push([i, Object.assign({ role: "user", title: M("context.msg.attachment", { name: attachmentName(a) }), text: attachmentValue(a),
              token: !isImage(a) && truthy(entry) ? tk(L(entry)) : 0 }, isImage(a) || (!truthy(entry) && truthy(g(a, "assetId"))) ? { image: true } : {})]);
          }
        } else if (isUserTool(e)) {
          const c = userCommand(d) + "\n" + toolText(d);
          conv.push([i, { role: "user", title: M("context.msg.userTool"), text: cut(c), token: tk(L(c)) }]);
        } else if (t === "assistant.message") {
          const by = synthetic.has(e) ? "harness" : "llm";
          for (const r of or_(g(d, "toolRequests"), [])) {
            const a = argsStr(g(r, "arguments"));
            conv.push([i, { role: "assistant", title: M("context.msg.toolCall", { by, name: S(r.name) }), text: cut(a, 1500), token: tk(L(a)) }]);
          }
          if (truthy(g(d, "content"))) conv.push([i, { role: "assistant", title: M("context.msg.llmReply"), text: cut(d.content), token: tk(L(d.content)) }]);
        } else if (t === "tool.execution_complete") {
          const res = toolText(d);
          conv.push([i, { role: "tool", title: M("context.msg.toolResult", { name: S(execNameOf(d.toolCallId)) }), text: cut(res), token: tk(L(res)) }]);
          for (const b of imagesOf(d)) conv.push([i, { role: "tool", title: M("context.msg.toolImage", { name: S(execNameOf(d.toolCallId)) }), text: imageInfo(b), token: 0, image: true }]);
        } else if (t === "skill.invoked") {
          const c = g(d, "content", "") || "";
          conv.push([i, { role: "skill", title: M("context.msg.skill", { name: S(g(d, "name")) }), text: cut(c), token: tk(L(c)), level: 4 }]);
        } else if (t === "skill.invoked_ref") {
          const n = or_(g(d, "contentLength"), 0);
          const key = S(g(d, "name")) + "\u0000" + fl(n);
          const text = skillContent.has(key) ? cut(skillContent.get(key))
            : M("context.msg.skillNotRewritten", { n: fl(n), id: S(g(d, "contentId", "?")) });
          conv.push([i, { role: "skill", title: M("context.msg.skillAgain", { name: S(g(d, "name")) }), text, token: tk(fl(n)), level: 4 }]);
        } else if (t === "system.notification") {
          const c = g(d, "content", "") || "";
          conv.push([i, { role: "user", title: M("context.msg.notification"), text: cut(c), token: tk(L(c)) }]);
        } else if (t === "session.compaction_complete" && g(d, "success") === true && truthy(g(d, "summaryContent"))) {
          // Compaction: from here on the summary stands in for the messages before it (buildContext drops them)
          const c = g(d, "summaryContent", "") || "";
          conv.push([i, { role: "summary", title: M("context.msg.summary", { n: fl(or_(g(d, "messagesRemoved"), 0)) }), text: cut(c), token: tk(L(c)), compaction: true }]);
        }
      }
      return conv;
    }

    const convMain = conversation(mainAll, tok);
    const encryptedMain = mainAll.filter((e) => e.type === "assistant.message" && encryptedReasoning(e.data)).map(I);

    function buildContext(u, conv, encryptedIdx, cutAt, since, sys, sinceSummary = since) {
      // After a compaction the conversation starts at its summary. Which of the earlier messages the harness kept
      // is not in the log (only their count, messagesRemoved); the player shows the summary in place of all of them,
      // and scaleTo() below still makes the rows add up to the measured total.
      let from = -1;
      for (const [i, it] of conv) if (it.compaction && i < cutAt) from = i;
      const items = conv.filter(([i]) => i >= from && i < cutAt).map(([i, it]) => {
        // The summary is new for the first call made after the compaction, also when that call opens the next prompt
        const o = Object.assign({}, it, { new: i > (it.compaction ? sinceSummary : since) });
        delete o.compaction;
        return o;
      });
      const tin = g(u, "inputTokens", 0);
      const toolsTok = g(u, "toolTokenCount", 0);
      const systemTok = tin > 0 ? Math.min(sys.token, Math.max(tin - toolsTok, 0)) : sys.token;
      const histTok = Math.max(tin - toolsTok - systemTok, 0);
      const scaled = scaleTo(items, histTok, encryptedIdx.filter((i) => i > from && i < cutAt).length);
      return {
        kind: "context", total: tin, cache_read: g(u, "cacheReadTokens", 0), tools: toolsTok,
        tool_count: g(u, "availableToolCount", 0), system: systemTok, system_sections: sys.sections,
        history: histTok, items, scaling: scaled,
        cache_written: g(u, "cacheWriteTokens"), cache_ttl: g(u, "cacheTtlSeconds"),
        limit: g(u, "maxPromptTokens"),
        cost: cost(u),
        ...(sys.estimated ? { system_estimated: true } : {}),
        // No usage record: the messages are known, the measured numbers are not
        ...(u === null ? { unmeasured: true } : {}),
      };
    }

    // A compaction that comes after a prompt's last turn (the user ran /compact between two prompts) is shown at the start
    // of the next prompt, in the order it happened. Without an agentStop hook splitPrompts leaves it with the earlier prompt.
    const isCompaction = (e) => (e.type === "session.compaction_start" || e.type === "session.compaction_complete") && !truthy(g(e, "agentId"));
    const mainTurnStarts = mainAll.filter((e) => e.type === "assistant.turn_start").map(I);
    const carried = prompts.map(() => []);
    prompts.forEach((p, pi) => {
      if (pi + 1 >= prompts.length) return;
      let lastTurn = -1;
      for (const e of p.events) if (!truthy(g(e, "agentId")) && (e.type === "assistant.turn_start" || e.type === "assistant.turn_end")) lastTurn = I(e);
      carried[pi + 1] = p.events.filter((e) => isCompaction(e) && I(e) > lastTurn);
    });

    const out = [];
    const warnings = [];
    let prevMeasured = null; // the previous measured main call: { model, sys }
    prompts.forEach((p, pi) => {
      const pn = pi + 1;
      let evs = p.events;
      const rs = [];
      // A session reopened before this prompt: what was pending before the resume (e.g. the sessionEnd hook) isn't part of it.
      // A resume after the user's message (each `copilot -p --continue` run writes one) must not cut the prompt's own turns away.
      const userAt = evs.indexOf(p.user);
      evs.forEach((e, i) => { if (i < userAt && (e.type === "session.start" || e.type === "session.resume") && !truthy(g(e, "agentId"))) rs.push(i); });
      if (rs.length) evs = evs.slice(rs[rs.length - 1]);
      const main = evs.filter((e) => !truthy(g(e, "agentId")));
      const subEvents = new Map();
      for (const e of evs) {
        const aid = g(e, "agentId");
        if (truthy(aid)) { if (!subEvents.has(aid)) subEvents.set(aid, []); subEvents.get(aid).push(e); }
      }
      const user = p.user.data;
      const userI = I(p.user);
      const steps = [];
      const sortKey = [userI];

      function add(frm, to, level, label, title, text, details = null, kind = "normal", k = null) {
        steps.push({ from: frm, to, level, label, title, description: text, details: or_(details, []), kind, _k: k === null || k === undefined ? sortKey[0] : k });
        return steps[steps.length - 1];
      }

      const hookEnd = new Map();
      for (const e of evs) if (e.type === "hook.end") hookEnd.set(e.data.hookInvocationId, e.data);
      const shownHooks = new Set();

      function hookStep(e, k = null) {
        const d = e.data;
        shownHooks.add(d.hookInvocationId);
        const he = hookEnd.has(d.hookInvocationId) ? hookEnd.get(d.hookInvocationId) : {};
        const ht = d.hookType;
        const outp = or_(g(he, "output"), {});
        const input = {};
        for (const [k_, v] of Object.entries(g(d, "input", {}) || {})) {
          if (!["sessionId", "timestamp", "cwd", "transcriptPath"].includes(k_)) input[k_] = v;
        }
        const det = [{ label: M("hook.input"), text: cut(pyJson(input, 2), 1500) }];
        if (truthy(outp)) det.push({ label: M("hook.output"), text: cut(pyJson(outp, 2), 1500), highlight: true });
        const sub = truthy(g(e, "agentId"));
        add("cli", "hooks", 5, M("hook.label", { type: S(ht), sub }), M("hook.title", { type: S(ht), sub }),
          M("hook.text", { desc: HOOK_DESCRIPTIONS.has(ht) ? M("hook.desc." + ht) : "", added: truthy(g(outp, "additionalContext")) }),
          det, "hook", k);
      }

      const ownOrPrompt = (e) => Math.max(I(e), userI);

      // 1) prompt
      const added = strip(String(g(user, "transformedContent", "") || "").split(String(g(user, "content", "") || "")).join(""));
      let det = [{ label: M(truthy(g(user, "source")) ? "prompt.sent.content" : "prompt.typed"), text: cut(g(user, "content", "")), highlight: true }];
      const atts = attachmentsOf(user);
      if (atts.length) det.push({ kind: "summary", label: M("attachment.title", { n: atts.length }), rows: atts.map((a) => [attachmentName(a), attachmentValue(a)]) });
      for (const a of atts) if (isImage(a)) det.push(Object.assign(imageBlock(a, attachmentName(a)), { info: null })); // its type and size are in the table above
      let mode = null;
      for (const e of mainAll) if (e.type === "session.mode_changed" && I(e) < userI) mode = g(e.data, "newMode");
      const agentRows = truthy(mode) && mode !== "interactive" ? [[M("prompt.modeRow"), S(mode)]] : [];
      // A custom agent the user works with (--agent, /agent): its instructions are in the system prompt
      let agent = null;
      for (const e of mainAll) if (I(e) < userI && (e.type === "subagent.selected" || e.type === "subagent.deselected")) agent = e.type === "subagent.selected" ? e.data : null;
      if (agent) agentRows.push([M("prompt.agentRow"), S(or_(g(agent, "agentDisplayName"), g(agent, "agentName", "?")))]);
      if (agentRows.length) det.push({ kind: "summary", label: M("prompt.mode"), rows: agentRows });
      const source = g(user, "source"), delivery = g(user, "delivery");
      const sentRows = [];
      if (delivery === "steering" || delivery === "queued") sentRows.push([M("prompt.sent.delivery"), M("prompt.sent." + delivery)]);
      if (truthy(source)) sentRows.push([M("prompt.sent.source"), S(source)]);
      if (sentRows.length) det.push({ kind: "summary", label: M("prompt.sent.title"), rows: sentRows });
      const rewind = main.filter((e) => isRewind(e) && I(e) < userI).pop();
      if (rewind) det.push({ kind: "summary", label: M("prompt.rewind.title"), rows: [[M("prompt.rewind.message"), S(g(rewind.data, "message", "?"))]], level: 3 });
      if (added) det.push({ label: M("prompt.added"), text: cut(added), level: 3 });
      // Auto mode: which model the harness's router picked for this prompt, with the reason and scores as the log writes them
      const firstTurn = main.find((e) => e.type === "assistant.turn_start");
      const until = firstTurn ? I(firstTurn) : I(main[main.length - 1]) + 1;
      const lastBefore = mainTurnStarts.filter((i) => i < userI).pop() ?? -1;
      const choice = autoChoices.filter((e) => !truthy(g(e, "agentId")) && I(e) > lastBefore && I(e) < until).pop();
      if (choice) {
        const cd = choice.data, rowsM = [[M("prompt.auto.model"), S(modelNames.get(g(cd, "chosenModel")) || g(cd, "chosenModel", "?"))]];
        if (truthy(g(cd, "selectionReason"))) rowsM.push([M("prompt.auto.reason"), S(cd.selectionReason)]);
        const scores = Object.entries(or_(g(cd, "categoryScores"), {})).sort((a, b) => fl(b[1]) - fl(a[1]));
        if (scores.length) rowsM.push([M("prompt.auto.scores"), M("prompt.auto.scoresValue", { list: scores.map(([n, v]) => M("prompt.auto.score", { name: n, score: fl(v) })) })]);
        det.push({ kind: "summary", label: M("prompt.auto.title"), rows: rowsM, level: 3 });
      }
      for (const e of main) {
        if (e.type === "hook.start" && e.data.hookType === "sessionStart") hookStep(e, I(e) > userI ? ownOrPrompt(e) : userI - 0.5);
      }
      // `!command`: the user has the harness run a shell command without asking the LLM; what it prints joins the conversation
      for (const e of main) {
        // One after the last LLM call was never sent to the LLM in this prompt; the next prompt, if any, has it
        if (!isUserTool(e) || (I(e) > userI && !main.some((x) => x.type === "assistant.turn_start" && I(x) > I(e)))) continue;
        const asked = main.find((x) => x.type === "tool.user_requested" && g(x.data, "toolCallId") === g(e.data, "toolCallId")) || e;
        const cmd = userCommand(e.data);
        add("cli", "tools", 2, M("userTool.label", { command: shorten(cmd, 40) }), M("userTool.title"), M("userTool.text"),
          [{ label: M("userTool.command"), text: cut(cmd, 1500), highlight: true }], "tool", I(asked));
        add("tools", "cli", 2, M("tool.result.label"), M("userTool.resultTitle"), M("userTool.resultText"),
          [{ label: M("userTool.output"), text: cut(toolText(e.data)), highlight: true }], "return", I(e));
      }
      add("user", "cli", 1, M("prompt.label"), truthy(source) ? M("prompt.sent.bySource") : M("prompt.title"),
        M("prompt.text", { quote: shorten(g(user, "content", ""), 120), client: client || "github/cli" }), det, "main");
      for (const e of main) {
        if (e.type === "hook.start" && (e.data.hookType === "userPromptSubmitted" || e.data.hookType === "userPromptTransformed")) hookStep(e, ownOrPrompt(e));
      }

      // side model
      const snap = evs.find((e) => e.type === "model.messages_snapshot");
      if (snap) {
        const msgs = g(snap.data, "messages", []) || [];
        const smm = msgs.find((m) => g(m, "role") === "system");
        const sm0 = smm ? g(smm, "content", "") : "";
        const resp = evs.find((e) => e.type === "model.response");
        let rtxt = "";
        if (resp) {
          const raw = or_(g(resp.data, "response"), or_(g(resp.data, "output"), ""));
          const content = isDict(raw) ? g(raw, "content") : typeof raw === "string" ? raw : null;
          if (typeof content === "string" && strip(content)) {
            try { rtxt = pyJson(JSON.parse(content), 2); } catch (_) { rtxt = content; }
            rtxt = cut(rtxt, 1200);
          } else {
            rtxt = slice(pyJson(raw), 0, 600);
          }
        }
        const tse = evs.find((e) => e.type === "model.turn_started");
        const ts = tse ? tse.data : {};
        const smodel = truthy(g(ts, "model")) ? S(g(ts, "model")) : M("side.smallModel");
        add("cli", "side", 5, M("side.label", { model: smodel }), M("side.title", { model: smodel }), M("side.text"),
          [{ label: M("side.task"), text: cut(sm0, 1200) }].concat(rtxt ? [{ label: M("common.reply"), text: rtxt }] : []).concat(sidePrice(ts)),
          "llm").model = smodel;
      }

      // 2) LLM turns (main agent)
      const turnList = turns(main).map(([ts, msgs, tend]) => [ts, msgs.filter((m) => !synthetic.has(m)), tend]);
      const usage = main.filter((e) => e.type === "session.usage_record");
      // Permission: the harness asks before a tool that can change something runs. The log writes the request and its
      // outcome only when no rule decided (permission.requested / permission.completed); a tool refused by a rule has
      // only error.code "denied" on its result. The values are shown as the log writes them.
      const permAsked = new Map(), permDone = new Map();
      const startedAt = new Map(); // toolCallId → when the tool started (ms); with the result event's time: how long it ran
      // How long a step took, in whole milliseconds: on the step that comes back (ms). Measured values only.
      const took = (step, ms) => { if (typeof ms === "number" && isFinite(ms) && ms >= 0) step.ms = Math.round(ms); return step; };
      const starts = new Map(), comps = new Map(), subAgents = new Map(), humanAnswers = new Map();
      for (const e of evs) {
        if (e.type === "tool.execution_start") { starts.set(e.data.toolCallId, e.data); startedAt.set(e.data.toolCallId, Date.parse(e.timestamp)); }
        else if (e.type === "tool.execution_complete") { if (!isUserTool(e)) comps.set(e.data.toolCallId, e); }
        else if (e.type === "permission.requested") { const q = or_(g(e.data, "permissionRequest"), {}); if (truthy(g(q, "toolCallId"))) permAsked.set(q.toolCallId, q); }
        else if (e.type === "permission.completed" && truthy(g(e.data, "toolCallId"))) permDone.set(g(e.data, "toolCallId"), e.data);
        else if (e.type === "subagent.started") subAgents.set(g(e.data, "toolCallId"), e);
      }
      const ext = new Set();
      for (const e of main) {
        if (e.type === "external_tool.requested") ext.add(g(e.data, "toolCallId"));
        else if (e.type === "human_response.recorded") humanAnswers.set(g(e.data, "toolCallId"), e.data);
      }
      const skills = main.filter((e) => e.type === "skill.invoked").map((e) => e.data);
      const agentStop = main.filter((e) => e.type === "hook.start" && e.data.hookType === "agentStop").map(I);
      const toolHooks = new Map();
      const addHook = (cid, e) => { if (!toolHooks.has(cid)) toolHooks.set(cid, []); toolHooks.get(cid).push(e); };
      const hookBlocked = (cid) => [...hookEnd.values()].some((d) => g(d, "hookType") === "preToolUse" && isDict(g(d, "output")) && truthy(g(d.output, cid)));
      for (const e of main) {
        if (e.type === "hook.start" && ["preToolUse", "postToolUse", "preMcpToolCall"].includes(e.data.hookType)) {
          const inp = g(e.data, "input", {}) || {};
          const tcs = g(inp, "toolCalls", []) || [];
          const cid = or_(g(inp, "toolCallId"), tcs.length ? g(tcs[0], "id") : null);
          addHook(cid === undefined ? null : cid, e);
        }
      }
      const mcpIds = [...starts].filter(([, d]) => truthy(g(d, "mcpServerName"))).map(([c]) => c);
      const noId = toolHooks.get(null) || [];
      toolHooks.delete(null);
      // The hook's input names the server and the tool: a call with the same names is preferred, and a call that
      // already has its hook is left to the others (parallel MCP calls); among the rest, the closest in the log.
      const paired = new Set();
      for (const e of noId) {
        const inp = g(e.data, "input", {}) || {};
        const same = (c) => g(starts.get(c), "mcpServerName") === g(inp, "serverName") && g(starts.get(c), "mcpToolName") === g(inp, "toolName");
        let pool = mcpIds.filter((c) => !paired.has(c));
        if (pool.some(same)) pool = pool.filter(same);
        if (!pool.length) pool = mcpIds;
        let best = null, bestDist = Infinity;
        for (const c of pool) {
          const x = evs.find((x) => x.type === "tool.execution_start" && x.data.toolCallId === c);
          const dist = Math.abs(I(e) - I(x));
          if (dist < bestDist) { bestDist = dist; best = c; }
        }
        if (truthy(best)) { addHook(best, e); paired.add(best); }
      }

      function toolSteps(r, source = "cli", lvl = 2, byHarness = false) {
        const a = argsStr(g(r, "arguments"));
        const cid = r.toolCallId;
        const hooks = (toolHooks.get(cid) || []).slice().sort((x, y) => I(x) - I(y));
        for (const h of hooks) if (h.data.hookType !== "postToolUse") hookStep(h);
        const sd = starts.has(cid) ? starts.get(cid) : {};
        const sub = subAgents.get(cid);
        const question = humanAnswers.has(cid) || r.name === "ask_user";
        let tgt, tlabel, text;
        if (question) {
          tgt = "user"; tlabel = M("tool.ask.label", { name: S(r.name) });
          text = M(r.name === "exit_plan_mode" ? "tool.ask.plan" : "tool.ask.text");
        } else if (sub) {
          const sd_ = sub.data;
          tgt = "agent"; tlabel = or_(g(sd_, "agentDisplayName"), or_(g(sd_, "agentName"), r.name));
          text = M("tool.subagent.text", { name: S(tlabel), type: S(g(sd_, "agentName", "?")),
            task: truthy(g(sd_, "agentDescription")) ? M("tool.subagent.task", { task: shorten(sd_.agentDescription, 160) }) : "" });
        } else if (r.name === "read_agent" || r.name === "write_agent" || r.name === "list_agents") {
          tgt = "agent"; tlabel = r.name;
          text = M("tool.agentTool." + r.name);
        } else if (truthy(g(sd, "mcpServerName"))) {
          tgt = "mcp"; tlabel = or_(g(sd, "mcpToolName"), r.name);
          text = M("tool.mcp.text", { server: S(sd.mcpServerName), transport: S(g(sd, "mcpTransport", "?")) });
        } else if (ext.has(cid)) {
          tgt = "host"; tlabel = r.name;
          text = M("tool.host.text", { search: r.name === "tool_search_tool" });
        } else {
          tgt = "tools"; tlabel = r.name;
          text = M(r.name === "skill" ? "tool.builtin.skill" : "tool.builtin.text");
        }
        if (!starts.has(cid)) {
          add(source, tgt, lvl, M("tool.notRun.label", { name: nameOf(tlabel) }), M("tool.notRun.title", { name: nameOf(tlabel) }),
            M("tool.notRun.text"), [{ label: M("tool.notRun.args"), text: cut(a, 1500) }], "tool");
          return;
        }
        const toolName = nameOf(tlabel);
        if (byHarness) {
          tlabel = M("tool.harness.label", { name: nameOf(tlabel) });
          text = M(tgt === "agent" ? "tool.harness.text" : "tool.harness.other");
        }
        const done0 = comps.get(cid), err0 = done0 ? or_(g(done0.data, "error"), {}) : {};
        const pd = permDone.get(cid), pq = permAsked.get(cid);
        const permKind = pd ? String(g(or_(g(pd, "result"), {}), "kind", "")) : "";
        const denied = !!done0 && g(done0.data, "success") === false && (g(err0, "code") === "denied" || permKind.startsWith("denied"));
        const callDet = [{ label: M("tool.run.args"), text: cut(a, 1500) }];
        if (pd || pq) {
          const rowsP = [];
          if (pq && truthy(g(pq, "kind"))) rowsP.push([M("tool.permission.kind"), S(pq.kind)]);
          if (permKind) rowsP.push([M("tool.permission.result"), permKind]);
          if (pd && truthy(g(pd, "decisionSource"))) rowsP.push([M("tool.permission.source"), S(pd.decisionSource)]);
          if (rowsP.length) callDet.push({ kind: "summary", label: M("tool.permission.title"), rows: rowsP });
        }
        const call = denied
          ? add(source, tgt, lvl, M("tool.denied.label", { name: nameOf(tlabel) }), M("tool.denied.title", { name: nameOf(tlabel) }), M(hookBlocked(cid) ? "tool.denied.byHook" : "tool.denied.text"), callDet, "tool")
          : add(source, tgt, lvl, tlabel, M(byHarness ? "tool.harness.title" : "tool.run.title", { name: toolName }), text, callDet, "tool");
        // An MCP call names its server: the template shows the latest one on the MCP box and lists them all
        if (tgt === "mcp") Object.assign(call, { server: S(sd.mcpServerName), transport: S(g(sd, "mcpTransport", "?")), tool: S(or_(g(sd, "mcpToolName"), r.name)) });
        let c = comps.get(cid), endKey = null;
        if (c === undefined || c === null) {
          add(tgt, source, lvl, M("tool.noResult.label"), M("tool.noResult.title"), M("tool.noResult.text"), [], "return");
        } else {
          const ran = Date.parse(c.timestamp) - startedAt.get(cid);
          c = c.data;
          const res = toolText(c);
          const failed = g(c, "success") === false;
          const background = !!sub && String(res).startsWith("Agent started in background");
          // The main agent waits for a subagent that isn't in the background: its result comes after the subagent's own steps
          if (sub && !background) endKey = I(comps.get(cid));
          if (background) {
            took(add(tgt, source, lvl, M("tool.background.label"), M("tool.background.title"), M("tool.background.text"),
              [{ label: M("tool.returned"), text: cut(res), highlight: true }], "return"), ran);
          } else {
            const kind = denied ? "refused" : failed ? "error" : question ? "answer" : "result";
            took(add(tgt, source, lvl, M(`tool.${kind}.label`), M(`tool.${kind}.title`), M(denied ? "tool.refused.text" : failed ? "tool.error.text" : "tool.result.text"),
              [{ label: M("tool.returned"), text: cut(res), highlight: true }].concat(imagesOf(c).map((b) => imageBlock(b, M("attachment.toolImage")))), "return", endKey), question || denied ? NaN : ran); // a question waits for the user; a refused tool never ran
          }
        }
        if (r.name === "skill") {
          const args = g(r, "arguments");
          let sk;
          if (isDict(args)) {
            const wanted = g(or_(args, {}), "skill");
            sk = skills.find((s_) => g(s_, "name") === wanted);
            if (sk === undefined) sk = skills.length ? skills[0] : null;
          } else sk = skills.length ? skills[0] : null;
          if (truthy(sk)) {
            const path = g(sk, "path", "") || "";
            const rel = cwd && path.startsWith(cwd) ? relPath(path, cwd) : clean(path);
            const content = g(sk, "content", "") || "";
            add("cli", "skill", 4, M("skill.read.label"), M("skill.read.title", { path: rel }), M("skill.read.text"),
              [{ label: M("skill.read.file"), text: rel }], "tool");
            add("skill", "cli", 4, M("skill.content.label"), M("skill.content.title"),
              M("skill.content.text", { chars: L(content), tokens: tok(L(content)) }),
              [{ label: M("skill.content.file"), text: cut(content, 2500) }], "return");
          }
        }
        for (const h of hooks) if (h.data.hookType === "postToolUse") hookStep(h, endKey);
      }

      // Esc: the harness writes `abort` when the user stops the request. The LLM call it cut has no reply in the log.
      const lastTurnI = turnList.length ? I(turnList[turnList.length - 1][0]) : -1;
      const abort = main.find((e) => e.type === "abort" && I(e) > lastTurnI) || null;
      const mainError = main.some((e) => e.type === "session.error" && I(e) > lastTurnI);
      let lastText = "";
      const usageOf = turnUsage(turnList, usage, I);
      turnList.forEach(([tsr, msgs, tend], ci) => {
        const at = sentAt.get(tsr), before = sentBefore.get(tsr);
        // Something joined the call after its turn started: the call comes after it
        const joined = main.filter((e) => I(e) > I(tsr) && I(e) < at && (e.type === "user.message" || e.type === "system.notification" || synthetic.has(e)));
        sortKey[0] = joined.length ? at : I(tsr);
        const u = usageOf[ci] ? usageOf[ci].data.usage : null;
        // New in this call: what came after the previous one was sent
        const opening = Math.min(userI, ...main.filter(isUserTool).map(I)); // a !command before the prompt is new too
        const since = ci > 0 ? before - 1 : I(tsr) < userI ? Math.min(opening, before) - 1 : opening - 1;
        const context = buildContext(u, convMain, encryptedMain, at, since, systemAt(I(tsr)), Math.min(since, before - 1));
        const tl = toolList(usageOf[ci] ? I(usageOf[ci]) : tend ? I(tend) : I(tsr));
        if (tl) context.tool_list = tl;
        if (u) {
          // Why the cache may start over: a cache belongs to one model and matches only up to the first difference
          const now = { model: or_(g(u, "modelDisplayName"), g(u, "model")), sys: systemAt(I(tsr)).text };
          const reset = {};
          if (prevMeasured && truthy(now.model) && truthy(prevMeasured.model) && now.model !== prevMeasured.model) Object.assign(reset, { from: prevMeasured.model, to: now.model });
          if (prevMeasured && now.sys !== prevMeasured.sys) Object.assign(reset, { before: L(prevMeasured.sys), after: L(now.sys) });
          if (Object.keys(reset).length) context.changed = reset;
          if (prevMeasured && !truthy(context.cache_read)) context.cold = true; // not the first call, still nothing in the cache
          prevMeasured = now;
        }
        const nNew = context.items.filter((it) => it.new).length;
        const callModel = or_(g(u, "modelDisplayName"), or_(g(u, "model"), chosenModel(I(tsr))));
        const step = add("cli", "llm", 1, M("llm.call.label", { n: ci + 1 }), M("llm.call.title", { n: ci + 1 }),
          M("llm.call.text", { memory: !!(ci || pn > 1), first: !ci, new: nNew }), [context], "llm");
        if (truthy(callModel)) step.model = callModel;
        // Autopilot: the harness wrote a message by itself so that the work goes on
        const nudge = main.find((e) => isContinuation(e) && I(e) >= before && I(e) < at);
        if (nudge) step.details.unshift({ label: M("llm.call.continuation"), text: cut(g(nudge.data, "content", "") || g(nudge.data, "transformedContent", "")), highlight: true });
        const [reqs, text, reasoning] = merged(msgs);
        const outTok = g(u, "outputTokens", 0);
        if (reqs.length) {
          for (const [ri, r] of reqs.entries()) {
            const d2 = [{ label: M("llm.toolCall.request"), text: pyJson({ tool: r.name, arguments: g(r, "arguments") }, 2), highlight: true }];
            if (text) d2.push({ label: M("llm.toolCall.alsoText"), text: cut(text) });
            if (reasoning) d2.unshift({ label: M("llm.reasoning"), text: cut(reasoning, 1500), level: 3 });
            took(add("llm", "cli", 2, M("llm.toolCall.label", { name: S(r.name) }), M("llm.toolCall.title", { name: S(r.name) }),
              M("llm.toolCall.text", { n: reqs.length, i: ri + 1 }), d2, "return"), g(u, "duration"));
            toolSteps(r);
          }
        } else if (text || !((abort || mainError) && ci === turnList.length - 1)) {
          lastText = text || lastText;
          // The model can end its turn without writing anything (seen after it started a background subagent)
          const said = truthy(text) ? "llm.reply" : "llm.emptyReply";
          const d2 = truthy(text) ? [{ label: M("llm.reply.reply"), text: cut(text), highlight: true }] : [];
          if (reasoning) d2.unshift({ label: M("llm.reasoning"), text: cut(reasoning, 1500), level: 3 });
          took(add("llm", "cli", 1, M(said + ".label"), M(said + ".title"), M(said + ".text", { tokens: outTok }), d2, "return"), g(u, "duration"));
          const end = tend ? I(tend) : I(tsr);
          const next = ci + 1 < turnList.length ? I(turnList[ci + 1][0]) : null;
          const woke = next === null ? null : main.find((e) => I(e) > end && I(e) < next && (isContinuation(e) || e.type === "system.notification"));
          if (truthy(text) && next !== null && (woke || agentStop.some((a_) => end <= a_ && a_ < next))) {
            const why = !woke ? "agent" : isContinuation(woke) ? "autopilot" : truthy(g(or_(g(woke.data, "kind"), {}), "agentId")) ? "agent" : "other";
            add("cli", "user", 1, M("llm.interim.label"), M("llm.interim.title"), M("llm.interim.text", { why }),
              [{ label: M("common.shownReply"), text: cut(text) }], "main");
          }
        }
      });

      // 3) Subagents
      let nSubLlm = 0;
      const several = subEvents.size > 1; // with more than one subagent each of their steps says whose it is
      for (const [aid, aev] of subEvents) {
        const start = aev.find((e) => e.type === "subagent.started");
        const bd = start ? start.data : {};
        const name = or_(g(bd, "agentDisplayName"), or_(g(bd, "agentName"), "subagent"));
        const whose = { who: several ? M("subagent.whose", { agent: S(name) }) : "" };
        // The main agent waited for it: its last reply went back as the result of the tool call that started it
        const called = comps.get(g(bd, "toolCallId"));
        const waited = !!called && !toolText(called.data).startsWith("Agent started in background");
        const settings = {};
        for (const e of aev) {
          if (e.type === "subagent.configured" || e.type === "subagent.selected" || e.type === "session.model_change") Object.assign(settings, e.data);
        }
        const task = aev.find((e) => e.type === "user.message") || null;
        const asme = aev.find((e) => e.type === "system.message");
        const aSm = asme ? g(asme.data, "content", "") || "" : "";
        const aUsage = aev.filter((e) => e.type === "session.usage_record");
        let aRatio = ratio;
        if (aUsage.length && aSm) {
          const u0 = aUsage[0].data.usage;
          const gd = task ? g(task, "data", {}) : {};
          const gLen = task ? L(or_(g(gd, "transformedContent", ""), g(gd, "content", "")) || "") : 0;
          aRatio = (L(aSm) + gLen) / Math.max(g(u0, "inputTokens", 0) - g(u0, "toolTokenCount", 0), 1);
        }
        const aTok = (chars) => round(chars / aRatio);
        const aSecs = sections(aSm, aTok);
        const aConv = conversation(aev, aTok);
        const aEncrypted = aev.filter((e) => e.type === "assistant.message" && encryptedReasoning(e.data)).map(I);
        let requested;
        if (task) {
          let actual = null;
          for (const e of aUsage) {
            const uu = g(e.data, "usage");
            if (truthy(uu)) { actual = or_(g(uu, "modelDisplayName"), g(uu, "model")); break; }
          }
          requested = or_(g(settings, "model"), g(bd, "model", "?"));
          const rows = [[M("subagent.settings.type"), g(bd, "agentName", "?")], [M("subagent.settings.modelRequested"), requested]];
          if (truthy(actual) && actual !== requested) rows.push([M("subagent.settings.modelActual"), actual]);
          if (truthy(g(settings, "reasoningEffort"))) rows.push([M("subagent.settings.effort"), settings.reasoningEffort]);
          if (truthy(g(bd, "modelSelectionSource"))) {
            const mss = bd.modelSelectionSource;
            rows.push([M("subagent.settings.modelSelection"), M("subagent.settings.modelSelectionValue", { source: S(mss), reason: modelSource(mss) || "?" })]);
          }
          add("cli", "agent", 4, M("subagent.task.label"), M("subagent.task.title", { name: S(name) }), M("subagent.task.text"),
            [{ label: M("subagent.task.taskText"), text: cut(g(task.data, "content", "")), highlight: true },
              { kind: "summary", label: M("subagent.settings.title"), rows }], "tool", I(task));
        }
        const aTurns = turns(aev);
        const errors = aev.filter((e) => e.type === "session.error");
        const aUsageOf = turnUsage(aTurns, aUsage, I);
        aTurns.forEach(([tsr, msgs, tend], ci) => {
          nSubLlm += 1;
          const ti = I(tsr);
          const u = aUsageOf[ci] ? aUsageOf[ci].data.usage : null;
          let d3 = [];
          if (truthy(u)) {
            const since = ci > 0 ? I(aTurns[ci - 1][0]) : task ? I(task) - 1 : -1;
            d3 = [buildContext(u, aConv, aEncrypted, ti, since, { token: aTok(L(aSm)), sections: aSecs })];
          }
          const mdl = or_(g(or_(u, {}), "modelDisplayName"), g(or_(u, {}), "model"));
          const step = add("agent", "llm", 4, M("subagent.llm.label", { n: ci + 1 }), M("subagent.llm.title", { n: ci + 1, ...whose }),
            M("subagent.llm.text", { model: truthy(mdl) ? M("subagent.llm.model", { model: S(mdl) }) : "", usage: truthy(u) }),
            d3, "llm", ti);
          if (truthy(mdl)) step.model = mdl;
          else if (task && requested !== "?") step.model = M("model.requestedNotRun", { model: S(requested) });
          const end = tend ? I(tend) : ti;
          for (const h of errors) {
            if (ti < I(h) && I(h) <= end + 2) {
              const hd = h.data;
              add("llm", "agent", 4, errorLabel(hd), M("error.title"),
                M("error.text", { code: S(g(hd, "errorCode", g(hd, "errorType", "?"))), sub: true }),
                [{ label: M("error.error"), text: cut(g(hd, "message", "")), highlight: true }], "return", ti + 0.1);
            }
          }
          const [reqs, text] = merged(msgs);
          for (const r of reqs) {
            add("llm", "agent", 4, M("llm.toolCall.label", { name: S(r.name) }), M("subagent.toolCall.title", { name: S(r.name), ...whose }),
              M("subagent.toolCall.text"), [{ label: M("subagent.toolCall.request"), text: pyJson({ tool: r.name, arguments: g(r, "arguments") }, 2) }], "return", ti + 0.2);
            const c = comps.get(r.toolCallId);
            if (c !== undefined && c !== null) {
              const res = toolText(c.data);
              add("agent", "tools", 4, r.name, M("subagent.toolRun.title", { name: S(r.name), ...whose }), M("subagent.toolRun.text"),
                [{ label: M("tool.returned"), text: cut(res, 1500) }], "tool", ti + 0.3);
            }
          }
          if (text) {
            add("llm", "agent", 4, M("llm.reply.label"), M("subagent.reply.title", whose), M("subagent.reply.text"),
              [{ label: M("common.reply"), text: cut(text), highlight: true }], "return", ti + 0.4);
          }
        });
        for (const e of aev) {
          if (e.type === "subagent.failed") {
            const fd = e.data;
            const reason = modelSource(g(fd, "modelSelectionSource"));
            add("agent", "cli", 2, M("subagent.failed.label"), M("subagent.failed.title", { name: S(name) }),
              M(waited ? "subagent.failed.waited" : "subagent.failed.text", { model: reason ? M("subagent.failed.model", { model: S(g(fd, "model", "?")), reason }) : "" }),
              [{ label: M("error.error"), text: cut(g(fd, "error", "")), highlight: true }], "return", I(e));
          } else if (e.type === "subagent.completed") {
            const cd = e.data;
            const rows = [[M("subagent.done.duration"), M("subagent.done.seconds", { s: fl(g(cd, "durationMs", 0)) / 1000 })],
              [M("subagent.done.totalTokens"), M("common.integer", { n: fl(g(cd, "totalTokens", 0)) })],
              [M("subagent.done.toolCalls"), S(g(cd, "totalToolCalls", 0))]];
            const notification = main.find((x) => x.type === "system.notification" && g(or_(g(x.data, "kind"), {}), "agentId") === aid) || null;
            const d4 = [{ kind: "summary", label: M("subagent.done.summary"), rows }];
            if (notification) d4.push({ label: M("subagent.done.notification"), text: cut(g(notification.data, "content", "")), highlight: true });
            add("agent", "cli", 2, M("subagent.done.label"), M("subagent.done.title", { name: S(name) }),
              waited ? M("subagent.done.waited") : M("subagent.done.text", { notified: !!notification }), d4, "return", I(e));
          }
        }
      }

      if (abort) {
        add("user", "cli", 1, M("abort.label"), M("abort.title"), M("abort.text"),
          [{ kind: "summary", label: M("abort.event"), rows: [[M("abort.reason"), S(g(abort.data, "reason", "?"))]] }], "main", I(abort));
      }

      // A command left running in the background finished: the harness tells the agent (a subagent's is on its "done" step, unless it was started in another prompt)
      for (const e of main) {
        if (e.type !== "system.notification" || subEvents.has(g(or_(g(e.data, "kind"), {}), "agentId"))) continue;
        add("tools", "cli", 2, M("notification.label"), M("notification.title"), M("notification.text"),
          [{ label: M("notification.message"), text: cut(g(e.data, "content", "") || ""), highlight: true }], "return", I(e));
      }

      // Tool calls the harness adds by itself
      for (const e of main) {
        if (synthetic.has(e)) {
          sortKey[0] = I(e);
          for (const r of or_(g(e.data, "toolRequests"), [])) toolSteps(r, "cli", 2, true);
        }
      }

      // Compaction: the harness has the LLM summarize the conversation (/compact, or by itself when the context window
      // fills up). It is an LLM call of its own, with its own cost, but without a session.usage_record: everything is in
      // session.compaction_start / _complete.
      const givenAway = pi + 1 < prompts.length ? new Set(carried[pi + 1]) : new Set();
      const compEvents = carried[pi].concat(p.events.filter((e) => isCompaction(e) && !givenAway.has(e)));
      const compactions = compEvents.filter((e) => e.type === "session.compaction_complete");
      for (const e of compEvents) {
        if (e.type !== "session.compaction_start") continue;
        const sd = e.data, n = (k) => fl(or_(g(sd, k), 0));
        const rowsA = [[M("compaction.row.trigger"), S(g(sd, "trigger", "?"))],
          [M("compaction.row.context"), M("compaction.contextValue", { total: n("currentTokens"), system: n("systemTokens"), tools: n("toolDefinitionsTokens"), conversation: n("conversationTokens") })]];
        if (truthy(g(sd, "tokenLimit"))) rowsA.push([M("compaction.row.limit"), M("num.tokens", { n: n("tokenLimit") })]);
        const a = add("cli", "llm", 3, M("compaction.label"), M("compaction.title"), M("compaction.text", { trigger: S(g(sd, "trigger", "?")) }),
          [{ kind: "summary", label: M("compaction.before"), rows: rowsA }], "llm", I(e));
        const c = compactions.find((x) => g(x.data, "compactionAttemptId") === g(sd, "compactionAttemptId"));
        const used = c ? or_(g(c.data, "compactionTokensUsed"), {}) : {};
        const cm = or_(g(used, "modelDisplayName"), or_(g(used, "model"), g(sd, "model")));
        if (truthy(cm)) a.model = cm;
        if (!c) continue;
        const cd = c.data, m = (k) => fl(or_(g(cd, k), 0));
        if (g(cd, "success") !== true) {
          add("llm", "cli", 3, M("compaction.failed.label"), M("compaction.failed.title"), M("compaction.failed.text"),
            [{ label: M("compaction.outcome"), text: S(g(cd, "outcome", g(cd, "error", "?"))), highlight: true }], "return", I(c));
          continue;
        }
        const rowsB = [[M("compaction.row.removed"), M("compaction.removedValue", { removed: m("messagesRemoved"), total: m("preCompactionMessagesLength") })],
          [M("compaction.row.tokens"), M("compaction.tokensValue", { before: m("preCompactionTokens"), after: m("postCompactionTokens") })]];
        if (truthy(used)) rowsB.push([M("compaction.row.call"), M("compaction.callValue", { input: fl(or_(g(used, "inputTokens"), 0)), output: fl(or_(g(used, "outputTokens"), 0)) })]);
        const det = [{ label: M("compaction.summary"), text: cut(g(cd, "summaryContent", "") || ""), highlight: true },
          { kind: "summary", label: M("compaction.result"), rows: rowsB }];
        const cc = cost(used);
        if (cc) det.push({ kind: "cost", cost: cc });
        add("llm", "cli", 3, M("compaction.done.label"), M("compaction.done.title"),
          M("compaction.done.text", { removed: m("messagesRemoved"), before: m("preCompactionTokens"), after: m("postCompactionTokens") }), det, "return", I(c));
      }

      // Errors in the main flow
      for (const e of main) {
        if (e.type === "session.error") {
          const hd = e.data;
          add("llm", "cli", 2, errorLabel(hd), M("error.title"),
            M("error.text", { code: S(g(hd, "errorCode", g(hd, "errorType", "?"))), sub: false }),
            [{ label: M("error.error"), text: cut(g(hd, "message", "")), highlight: true }], "return", I(e));
        }
      }

      // The remaining hooks, each in its own place
      for (const e of evs) {
        if (e.type === "hook.start" && !shownHooks.has(e.data.hookInvocationId)) hookStep(e, I(e));
      }

      const nTools = [...comps.values()].filter((c) => !truthy(g(c, "agentId"))).length;
      // Which tools those were, in the order they were first called: "view ×3" (the final step's sentence lists them)
      const byName = new Map();
      for (const c of comps.values()) {
        if (truthy(g(c, "agentId"))) continue;
        const sd0 = starts.get(c.data.toolCallId) || {}, nm = S(or_(g(sd0, "mcpToolName"), or_(g(sd0, "toolName"), "?")));
        byName.set(nm, (byName.get(nm) || 0) + 1);
      }
      const toolNames = [...byName].map(([nm, k]) => (k > 1 ? `${nm} ×${k}` : nm));
      const nLlm = turnList.length;
      // Autopilot ends its work by calling task_complete; the summary it gives is what the developer reads as the reply
      const finished = main.filter((e) => e.type === "session.task_complete" && truthy(g(e.data, "summary"))).pop();
      let last = (finished ? finished.data.summary : "") || lastText;
      // The next message came while the agent was working: this request has no reply of its own, the work goes on there
      const nextUser = pi + 1 < prompts.length ? prompts[pi + 1] : null;
      const steered = !!nextUser && !lastText && !finished && nextUser.events.some((e) => e.type === "assistant.turn_start" && !truthy(g(e, "agentId")) && I(e) < I(nextUser.user));
      if (!last && !steered) {
        find: for (let a_ = turnList.length - 1; a_ >= 0; a_--) {
          const ms = turnList[a_][1];
          for (let b_ = ms.length - 1; b_ >= 0; b_--) {
            if (truthy(g(ms[b_].data, "content"))) { last = ms[b_].data.content; break find; }
          }
        }
      }
      const lastDet = last ? [{ label: M("common.shownReply"), text: cut(last) }] : [];
      // Files the file tools named, in the order they were first touched, with the tools as the log names them.
      // Only calls that succeeded; a shell command's files aren't in the log as such, so they aren't guessed.
      const touched = new Map();
      for (const c of comps.values()) {
        if (g(c.data, "success") === false) continue;
        const sd0 = starts.get(c.data.toolCallId);
        if (!sd0 || truthy(g(sd0, "mcpServerName"))) continue;
        const nm = S(or_(g(sd0, "toolName"), "?")), a0 = g(sd0, "arguments");
        const paths = [];
        if (typeof a0 === "string") {
          for (const m of a0.matchAll(/^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/gm)) paths.push(m[1].trim());
        } else if (FILE_TOOLS.has(nm) && typeof g(a0, "path") === "string") paths.push(a0.path);
        for (const f of paths) {
          const key = cwd && f.startsWith(cwd) ? relPath(f, cwd) || "." : clean(f);
          if (!touched.has(key)) touched.set(key, new Map());
          touched.get(key).set(nm, (touched.get(key).get(nm) || 0) + 1);
        }
      }
      if (touched.size) {
        const rowsF = [...touched].slice(0, 40).map(([f, by]) => [f, [...by].map(([nm, k]) => (k > 1 ? `${nm} ×${k}` : nm)).join(" · ")]);
        if (touched.size > 40) rowsF.push([M("final.filesMore", { n: touched.size - 40 }), ""]);
        lastDet.push({ kind: "summary", level: 2, label: M("final.files", { n: touched.size }), rows: rowsF });
      }
      for (const e of main) {
        if (e.type === "session.warning") lastDet.push({ label: M("final.warning"), text: cut(g(e.data, "message", "") || ""), highlight: true });
      }
      const unknown = new Map();
      for (const e of evs) {
        const t = g(e, "type", "?");
        if (!KNOWN_EVENTS.has(t) && !KNOWN_PREFIXES.some((o) => String(t).startsWith(o))) {
          if (!unknown.has(t)) unknown.set(t, []);
          unknown.get(t).push(e);
        }
      }
      if (unknown.size) {
        for (const [t, v] of unknown) warnings.push([pn, t, v.length]);
        lastDet.push({
          kind: "summary", level: 5, label: M("final.unknownEvents"),
          rows: [...unknown].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .map(([t, v]) => [S(t), M("final.unknownRow", { n: v.length, sample: shorten(pyJson(g(v[0], "data", {})), 90) })]),
        });
      }
      // The prompt's total cost
      const allUsage = evs.filter((e) => e.type === "session.usage_record");
      let promptCredits = null; // the prompt's total in AI credits, when the log has costs
      const nano = allUsage.map((x) => g(or_(g(x.data.usage, "copilotUsage"), {}), "totalNanoAiu"));
      const compNano = compactions.map((x) => g(or_(g(or_(g(x.data, "compactionTokensUsed"), {}), "copilotUsage"), {}), "totalNanoAiu")).filter((n) => n !== null);
      if (nano.some((n) => n !== null) || compNano.length) {
        const cps = events.filter((e) => e.type === "session.usage_checkpoint");
        let lastI = userI, any = false;
        for (const e of p.events) {
          if (!truthy(g(e, "agentId"))) { lastI = any ? Math.max(lastI, I(e)) : I(e); any = true; }
        }
        const after = cps.filter((c) => I(c) > lastI);
        const before = cps.filter((c) => I(c) < userI);
        let prem = null;
        if (after.length && !rewind) { // after a rewind the difference would count the removed prompts too
          const a1 = or_(g(after[0].data, "totalPremiumRequests"), 0);
          const a0 = before.length ? or_(g(before[before.length - 1].data, "totalPremiumRequests"), 0) : 0;
          prem = a1 - a0;
          if (Number.isInteger(prem) && (a1 instanceof PyFloat || a0 instanceof PyFloat)) prem = new PyFloat(prem);
        }
        const compCredits = compNano.reduce((t, n) => t + n, 0) / 1e9;
        const totalCredits = nano.reduce((t, n) => t + or_(n, 0), 0) / 1e9 + compCredits;
        const rows2 = [
          [M("cost.prompt.llmCalls"), M("cost.prompt.llmCallsValue", { n: nLlm, sub: nSubLlm })],
          [M("cost.prompt.total"), M("cost.prompt.totalValue", { credits: totalCredits, usd: totalCredits * CREDIT_USD, sub: nSubLlm > 0 })],
          [M("cost.prompt.perCall"), M("cost.prompt.perCallValue", {
            list: nano.map((n, j) => M("cost.prompt.perCallItem", { credits: or_(n, 0) / 1e9, sub: truthy(g(allUsage[j], "agentId")) })) })],
        ];
        if (compNano.length) rows2.push([M("cost.prompt.compaction"), M("cost.prompt.compactionValue", { credits: compCredits })]);
        if (truthy(monthlyCredits)) {
          rows2.push([M("cost.prompt.monthly"), M("cost.prompt.monthlyValue", { percent: (100 * totalCredits) / monthlyCredits, allowance: monthlyCredits })]);
        }
        if (prem !== null) rows2.push([M("cost.prompt.premium"), M("cost.prompt.premiumValue", { n: S(prem) })]);
        lastDet.push({ kind: "summary", label: M("cost.prompt.title"), rows: rows2, level: 3 });
        promptCredits = totalCredits;
      }
      const ending = abort ? "stopped" : steered ? "steered" : !last ? "noReply" : null;
      add("cli", "user", 1, M(ending ? `final.${ending}.label` : "final.label"), M(ending ? `final.${ending}.title` : "final.title"), M("final.summary", { llm: nLlm, sub: nSubLlm, tool: nTools, names: toolNames }),
        lastDet, "main", Infinity);
      let lastModel = null;
      for (const s_ of steps) {
        if (s_.to === "llm" && truthy(s_.model)) lastModel = s_.model;
        else if (s_.from === "llm" && truthy(lastModel) && !("model" in s_)) s_.model = lastModel;
      }
      steps.sort((a, b) => a._k - b._k);
      for (const s_ of steps) delete s_._k;
      out.push({ no: pn, text: shorten(g(user, "content", ""), 60), steps, summary: Object.assign({ llm: nLlm, tools: nTools }, promptCredits === null ? {} : { credits: promptCredits }) });
    });
    return { model, client, ratio: roundN(ratio, 2), prompts: out, warnings, monthly_credits: monthlyCredits === undefined ? null : monthlyCredits, credit_usd: CREDIT_USD };
  }

  /** "2,5,7" or "3-6" → the prompts with those numbers */
  function selectPrompts(prompts, spec) {
    const chosen = new Set();
    for (let part of String(spec).split(",")) {
      part = part.trim();
      if (part.indexOf("-") >= 0) {
        const [lo, hi] = part.split("-", 2).map((x) => parseInt(x, 10));
        for (let n = lo; n <= hi; n++) chosen.add(n);
      } else if (part) chosen.add(parseInt(part, 10));
    }
    return prompts.filter((p) => chosen.has(p.no));
  }

  /** --list output: the prompts in the session */
  function list(events) {
    return splitPrompts(events).map((p, i) => {
      const main = p.events.filter((e) => !truthy(g(e, "agentId")));
      const nLlm = main.filter((e) => e.type === "assistant.turn_start").length;
      const nTool = main.filter((e) => e.type === "tool.execution_start").length;
      const nSub = p.events.filter((e) => truthy(g(e, "agentId")) && e.type === "assistant.turn_start").length;
      const [first, n] = firstLine(g(p.user.data, "content", ""), 70);
      return `${String(i + 1).padStart(3)}. ${first}${n ? ` (+${n} ${n === 1 ? "line" : "lines"})` : ""}  ·  ${nLlm} LLM, ${nTool} tool` + (nSub ? ` · subagent: ${nSub} LLM` : "");
    });
  }

  /** Guesses the home folder from the log when none is given (raw text is JSON-escaped, so backslashes are doubled). */
  function findHome(text) {
    const m = /(\/Users\/[^\/"\\\s]+|\/home\/[^\/"\\\s]+|[A-Za-z]:\\\\Users\\\\[^\\"\s]+)(?:\/|\\\\)\.copilot/.exec(text);
    return m ? m[1].split("\\\\").join("\\") : "";
  }

  const API = { read, redact, SECRET_ROWS, splitPrompts, build, shorten, clean, systemSections, skillGroups, selectPrompts, list, findHome, KNOWN_EVENTS };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.CopilotParser = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
