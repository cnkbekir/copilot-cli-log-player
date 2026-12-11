/* Copilot oturum logu (events.jsonl) ayrıştırıcısı: uret() olayları oynatıcının adım listesine çevirir.
   Hem tarayıcıda (oynatıcı şablonunun içine gömülür) hem Node'da çalışır; bağımlılığı yoktur.

   Aralık 2026'ya kadar bir Python sürümü de vardı ve bu dosya onunla birebir aynı veriyi üretiyordu.
   Python davranışını taklit eden yardımcılar o günlerden kalma ve çıktıyı belirlediği için duruyor:
   uzunluklar kod noktası sayısıdır, yuvarlama yarımı çifte yuvarlar, JSON metni ", " ve ": " ayırıcılarını
   kullanır, `veya`/`dogru` boş liste/sözlüğü de yanlış sayar. Bunları değiştirirseniz sayılar ve metinler
   değişir; tests/duman.test.mjs bunu kayıtlı beklenen çıktıyla (examples/demo-beklenen.json) yakalar.

   Metin üretmez: arayüzde görünecek her metin bir mesaj nesnesidir, {k: "anahtar", p: {parametreler}}.
   Metinler locales/<dil>.json dosyalarındadır; şablon onları gösterirken biçimler (sayılar da orada
   biçimlenir). Logdan gelen içerik (prompt'lar, tool adları, dosya içerikleri) düz metin kalır.

   Dikkat: bu dosya HTML'e <script> içine olduğu gibi gömülür; script bitiş etiketi ve HTML yorum
   başlangıcı hiçbir yerde (yorumlarda da) geçmemeli. tests/duman.test.mjs bunu denetler. */
(function (kok) {
  "use strict";

  let HOME = "";
  const MAX_TEXT = 4000;

  // ---------- Python davranışını taklit eden yardımcılar ----------

  /** Logda "30000.0" diye yazılmış sayı: değeri tam sayı olsa da Python'da float'tır ve öyle yazdırılır. */
  class PyFloat extends Number {}
  const fl = (x) => (x instanceof PyFloat ? x.valueOf() : x);

  const own = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
  /** dict.get(k, d) */
  const g = (o, k, d = null) => (own(o, k) ? o[k] : d);
  const isDict = (x) => x !== null && typeof x === "object" && !Array.isArray(x) && !(x instanceof PyFloat);
  /** Python'daki doğruluk değeri: boş liste ve sözlük de yanlıştır. */
  function dogru(x) {
    if (x instanceof PyFloat) return x.valueOf() !== 0;
    if (x === null || x === undefined || x === false || x === 0 || x === "" || Number.isNaN(x)) return false;
    if (Array.isArray(x)) return x.length > 0;
    if (typeof x === "object") return Object.keys(x).length > 0;
    return true;
  }
  /** a or b */
  const veya = (a, b) => (dogru(a) ? a : b);

  const SUR = /[\uD800-\uDFFF]/;
  /** len(str): kod noktası sayısı */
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
  /** s[a:b] (kod noktasıyla) */
  function dilim(s, a, b) {
    if (!SUR.test(s)) return s.slice(a, b);
    return Array.from(s).slice(a, b).join("");
  }

  // str.isspace() karakterleri
  function bosluk(c) {
    return (c >= 9 && c <= 13) || (c >= 0x1c && c <= 0x20) || c === 0x85 || c === 0xa0 || c === 0x1680 ||
      (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
  }
  function strip(s, chars) {
    const sil = chars === undefined ? bosluk : (c) => chars.indexOf(String.fromCharCode(c)) >= 0;
    let a = 0, b = s.length;
    while (a < b && sil(s.charCodeAt(a))) a++;
    while (b > a && sil(s.charCodeAt(b - 1))) b--;
    return s.slice(a, b);
  }
  function rstrip(s) {
    let b = s.length;
    while (b > 0 && bosluk(s.charCodeAt(b - 1))) b--;
    return s.slice(0, b);
  }
  /** str.splitlines() */
  function satirlar(s) {
    if (!s) return [];
    const p = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
    if (p[p.length - 1] === "") p.pop();
    return p;
  }

  /** round(x): yarımı çifte yuvarlar */
  function yuvarla(x) {
    const f = Math.floor(x), d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }
  /** f"{x:.{b}f}": tam değer üzerinden, yarımı çifte yuvarlar */
  function sabit(x, b) {
    const eksi = x < 0 || Object.is(x, -0);
    const s = Math.abs(x).toFixed(Math.min(100, b + 60));
    const [ip, fp = ""] = s.split(".");
    let n = BigInt(ip + fp.slice(0, b));
    const kalan = fp.slice(b);
    if (kalan) {
      const ilk = kalan[0], kuyruk = kalan.slice(1).replace(/0+$/, "");
      if (ilk > "5" || (ilk === "5" && (kuyruk || n % 2n === 1n))) n += 1n;
    }
    const str = n.toString().padStart(b + 1, "0");
    return (eksi ? "-" : "") + (b ? str.slice(0, -b) + "." + str.slice(-b) : str);
  }
  /** round(x, 2) */
  const yuvarlaN = (x, b) => Number(sabit(x, b));

  /** repr(float) */
  function floatRepr(v) {
    if (!Number.isFinite(v)) return v > 0 ? "inf" : v < 0 ? "-inf" : "nan";
    const [m, e] = v.toExponential().split("e");
    const us = parseInt(e, 10);
    const eksi = m.startsWith("-") ? "-" : "";
    const rak = m.replace("-", "").replace(".", "");
    if (us >= -4 && us < 16) {
      if (us >= 0) {
        const ip = rak.slice(0, us + 1).padEnd(us + 1, "0");
        return eksi + ip + "." + (rak.slice(us + 1) || "0");
      }
      return eksi + "0." + "0".repeat(-us - 1) + rak;
    }
    const mant = rak[0] + (rak.length > 1 ? "." + rak.slice(1) : "");
    const ab = Math.abs(us);
    return eksi + mant + "e" + (us < 0 ? "-" : "+") + (ab < 10 ? "0" + ab : String(ab));
  }
  /** Python'da sayı → metin (JSON'dan gelen tam sayılar int sayılır) */
  function sayiMetni(v) {
    if (Number.isInteger(v)) return Math.abs(v) < 1e16 ? String(v) : BigInt(v).toString();
    return floatRepr(v);
  }
  /** str(v) */
  function S(v) {
    if (v === null || v === undefined) return "None";
    if (typeof v === "boolean") return v ? "True" : "False";
    if (typeof v === "number") return sayiMetni(v);
    if (v instanceof PyFloat) return floatRepr(v.valueOf());
    if (typeof v === "string") return v;
    return pyJson(v);
  }
  /** json.dumps(x, ensure_ascii=False[, indent]) */
  function pyJson(x, girinti) {
    const ic = girinti !== undefined && girinti !== null;
    function yaz(v, d) {
      if (v === null || v === undefined) return "null";
      if (typeof v === "boolean") return v ? "true" : "false";
      if (typeof v === "number") return Number.isFinite(v) ? sayiMetni(v) : v > 0 ? "Infinity" : v < 0 ? "-Infinity" : "NaN";
      if (v instanceof PyFloat) return Number.isFinite(v.valueOf()) ? floatRepr(v.valueOf()) : yaz(v.valueOf(), d);
      if (typeof v === "string") return JSON.stringify(v);
      if (Array.isArray(v)) {
        if (!v.length) return "[]";
        if (!ic) return "[" + v.map((a) => yaz(a, d)).join(", ") + "]";
        const p = " ".repeat(girinti * (d + 1));
        return "[\n" + v.map((a) => p + yaz(a, d + 1)).join(",\n") + "\n" + " ".repeat(girinti * d) + "]";
      }
      const ks = Object.keys(v);
      if (!ks.length) return "{}";
      if (!ic) return "{" + ks.map((k) => JSON.stringify(k) + ": " + yaz(v[k], d)).join(", ") + "}";
      const p = " ".repeat(girinti * (d + 1));
      return "{\n" + ks.map((k) => p + JSON.stringify(k) + ": " + yaz(v[k], d + 1)).join(",\n") + "\n" + " ".repeat(girinti * d) + "}";
    }
    return yaz(x, 0);
  }

  /** os.path.relpath (mutlak yollar için) */
  function goreliYol(yol, bas) {
    const ters = yol.indexOf("\\") >= 0 && yol.indexOf("/") < 0;
    const parca = (s) => s.split(ters ? /[\\/]/ : "/").filter((x) => x && x !== ".");
    const a = parca(yol), b = parca(bas);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    const out = [...Array(b.length - i).fill(".."), ...a.slice(i)];
    return out.length ? out.join(ters ? "\\" : "/") : ".";
  }

  /** Mesaj nesnesi: k = locales/<dil>.json içindeki anahtar, p = parametreler (sayı, düz metin, mesaj nesnesi ya da bunların listesi) */
  const M = (k, p) => (p === undefined ? { k } : { k, p });

  // ---------- Olayları okuma ve prompt'lara bölme ----------

  /** Ev dizinini ~ ile değiştir, geçici dosya yollarını gizle. */
  function temizle(text) {
    if (typeof text !== "string") text = pyJson(text);
    if (HOME) {
      text = text.split(HOME).join("~");
      // Windows yolu JSON içinde ters bölüleri ikilenmiş olarak da geçer
      if (HOME.indexOf("\\") >= 0) text = text.split(HOME.split("\\").join("\\\\")).join("~");
    }
    return text.replace(/\/var\/folders\/[^\s"]+/g, "<geçici dosya>");
  }

  /** Metnin ilk anlamlı satırı (limit karaktere kısaltılmış) ve kalan satır sayısı. */
  function ilkSatir(text, limit) {
    text = strip(temizle(text));
    const lines = satirlar(text).map((l) => strip(l)).filter((l) => l);
    let first = lines.length ? lines[0] : "";
    first = first.replace(/\*\*(.+?)\*\*/g, (_, a) => a);
    if (L(first) > limit) first = rstrip(dilim(first, 0, limit - 1)) + "…";
    return [first, Math.max(lines.length - 1, 0)];
  }
  /** Metnin ilk anlamlı satırını alıp limit karaktere kısaltır; başka satır da varsa sayısını ekleyen bir mesaj döner. */
  function kisalt(text, limit) {
    const [first, n] = ilkSatir(text, limit);
    return n ? M("content.moreLines", { text: first, n }) : first;
  }

  // Kesir ya da üs içeren ama değeri tam sayı olan sayıları PyFloat yapar (JSON.parse kaynak metni
  // verebiliyorsa: Node 21+, Chromium 114+, Firefox 135+; veremeyen tarayıcıda yalnızca "30000.0" yerine "30000" görünür).
  function canlandir(k, v, ctx) {
    if (typeof v === "number" && Number.isInteger(v) && ctx && typeof ctx.source === "string" && /[.eE]/.test(ctx.source)) return new PyFloat(v);
    return v;
  }

  /** events.jsonl metni → olay listesi (bozuk satırlar atlanır) */
  function oku(metin) {
    const events = [];
    for (let line of String(metin).replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
      line = strip(line);
      if (!line) continue;
      try {
        const e = JSON.parse(line, canlandir);
        if (isDict(e)) events.push(e);
      } catch (_) { /* yarım ya da bozuk satır */ }
    }
    return events;
  }

  /** promptlaraBol: olayları kullanıcı prompt'larına böler. */
  function promptlaraBol(events) {
    const prompts = [];
    let current = null, pending = [];
    const sahip = new Map();
    for (const e of events) {
      const t = e.type;
      const aid = g(e, "agentId");
      if (dogru(aid)) {
        if (t === "subagent.started" && current !== null) sahip.set(aid, current);
        const hedef = sahip.get(aid) || current || (prompts.length ? prompts[prompts.length - 1] : null);
        if (hedef === null) pending.push(e);
        else hedef.events.push(e);
        continue;
      }
      if (t === "user.message") {
        current = { user: e, events: pending.concat([e]) };
        prompts.push(current);
        pending = [];
        continue;
      }
      if (t === "system.notification") {
        const sid = g(veya(g(veya(g(e, "data"), {}), "kind"), {}), "agentId");
        if (sahip.has(sid)) {
          current = sahip.get(sid);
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

  // Adı çevrilen system prompt bölümleri (locales: system.section.<etiket>)
  const BOLUM_ADI = new Set(["tools", "code_change_instructions", "environment_limitations", "file_folder_and_symbol_links",
    "editing_constraints", "autonomy_and_persistence", "prohibited_actions"]);
  const BOLUM_DOSYA = { "GitHub Copilot Instructions": "copilot-instructions.md" };

  // Skill konumları (locales: system.location.<konum>)
  const KONUM = new Set(["project", "user", "plugin", "sdk"]);

  /** skillGruplari: skill listesini `<location>` etiketine göre böler. */
  function skillGruplari(blok) {
    const skiller = blok.match(/<skill>[\s\S]*?<\/skill>/g) || [];
    if (!skiller.length || !skiller.some((x) => x.includes("<location>")))
      return [[M("system.skillList", { n: skiller.length }), L(blok)]];
    const gruplar = new Map();
    for (const x of skiller) {
      const m = /<location>\s*([\s\S]*?)\s*<\/location>/.exec(x);
      const k = m ? m[1] : "";
      const [n, c] = gruplar.get(k) || [0, 0];
      gruplar.set(k, [n + 1, c + L(x)]);
    }
    let kalan = L(blok);
    for (const [, c] of gruplar.values()) kalan -= c;
    const diger = blok.replace(/<skill>[\s\S]*?<\/skill>|<\/?available_skills>/g, "");
    const ek = [];
    if (strip(diger)) ek.push([M("system.skillListOther"), kalan]);
    else {
      let buyuk = null;
      for (const [k, [, c]] of gruplar) if (buyuk === null || c > gruplar.get(buyuk)[1]) buyuk = k;
      const [n, c] = gruplar.get(buyuk);
      gruplar.set(buyuk, [n, c + kalan]);
    }
    const sonuc = [];
    for (const [k, [n, c]] of gruplar) {
      const konum = KONUM.has(k) ? M("system.location." + k) : k || M("system.location.none");
      sonuc.push([M("system.skillListGroup", { location: konum, n }), c]);
    }
    return sonuc.concat(ek);
  }

  /** Sistem prompt'unu üst düzey XML bölümlerine ayırır: [[ad, karakter], ...] */
  function sistemBolumleri(content) {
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
        name = b ? strip(strip(satirlar(b)[0], "# ")) : tag;
      }
      let size = L(content.slice(m.index, end));
      const sk = /<available_skills>[\s\S]*?<\/available_skills>/.exec(body);
      if (sk) {
        parts.push(...skillGruplari(sk[0]));
        size -= L(sk[0]);
      }
      parts.push([BOLUM_ADI.has(name) ? M("system.section." + name) : own(BOLUM_DOSYA, name) ? BOLUM_DOSYA[name] : name, size]);
      pos = end;
    }
    const covered = parts.reduce((t, p) => t + p[1], 0);
    const toplam = L(content);
    if (toplam - covered > 0) parts.push([M("system.otherText"), toplam - covered]);
    return parts;
  }

  // ---------- Adımları kurma (uret) ----------

  /** Etiket olarak gelen ad: mesaj nesnesi olduğu gibi, logdan gelen değer metin olarak */
  const ad = (x) => (isDict(x) && typeof x.k === "string" ? x : S(x));

  /** "hata 400" ya da kod yoksa "hata" */
  function hataEtiketi(hd) {
    const kod = strip(S(g(hd, "statusCode", "")));
    return kod ? M("error.labelCode", { code: kod }) : M("error.label");
  }

  function kes(text, n = MAX_TEXT) {
    text = temizle(veya(text, ""));
    const uz = L(text);
    return uz <= n ? text : M("content.truncated", { text: dilim(text, 0, n), n: uz - n });
  }

  const argsStr = (a) => (typeof a === "string" ? a : pyJson(a === undefined ? null : a, 2));

  // Bilinen token türleri (locales: cost.tokenType.<tür>)
  const KREDI_TUR = new Set(["input", "cache_read", "cache_write", "output"]);

  /** Bir LLM çağrısının maliyeti (copilotUsage): token türü başına adet, birim fiyat, tutar (nanoAIU). */
  function kredi(u) {
    const cu = veya(g(u, "copilotUsage"), {});
    if (g(cu, "totalNanoAiu") === null) return null;
    const satir = [];
    for (const d of veya(g(cu, "tokenDetails"), [])) {
      const birim = g(d, "costPerBatch", 0) / Math.max(g(d, "batchSize", 1), 1);
      const tt = g(d, "tokenType");
      satir.push({ tip: tt, tur: KREDI_TUR.has(tt) ? M("cost.tokenType." + tt) : tt, token: g(d, "tokenCount", 0), birim, tutar: g(d, "tokenCount", 0) * birim });
    }
    return { toplam: cu.totalNanoAiu, satirlar: satir };
  }

  const BILINEN_OLAYLAR = new Set([
    "user.message", "assistant.turn_start", "assistant.turn_end", "assistant.message",
    "tool.execution_start", "tool.execution_complete", "external_tool.requested", "external_tool.completed",
    "hook.start", "hook.end", "skill.invoked", "skill.invoked_ref", "subagent.started", "subagent.completed", "human_response.recorded",
    "session.usage_record", "session.usage_checkpoint", "system.message", "session.auto_mode_resolved",
    "subagent.failed", "session.error", "system.notification",
    "session.start", "session.resume", "session.shutdown", "session.permissions_changed",
    "instruction.update", "skill.context_delivered_ref", "subagent.deselected",
    "session.tool_baseline", "session.info",
    "subagent.configured", "subagent.selected", "session.model_change",
  ]);
  const BILINEN_ONEKLER = ["model."];

  function sifreliDusunce(d) {
    if (dogru(g(d, "encryptedContent"))) return true;
    const rb = g(d, "reasoningBlocks");
    return isDict(rb) && veya(g(rb, "blocks"), []).some((b) => isDict(b) && dogru(g(b, "encrypted_content")));
  }

  /** Mesajların tahmini token toplamını ölçülen konuşma toplamıyla eşitler. Dönüş: "fark", "olcek" ya da null. */
  function olcekle(items, hedef, sifreli = 0) {
    const toplam = items.reduce((t, it) => t + it.token, 0);
    if (hedef <= 0 || toplam <= 0) return null;
    if (toplam <= hedef) {
      if (hedef > toplam) {
        items.push({ rol: "gizli", baslik: M("context.hidden.title"), metin: M("context.hidden.text", { encrypted: sifreli }), token: hedef - toplam, yeni: false });
      }
      return "fark";
    }
    const ham = items.map((it) => (it.token * hedef) / toplam);
    const taban = ham.map((x) => Math.trunc(x));
    const kalan = hedef - taban.reduce((t, x) => t + x, 0);
    const sira = items.map((_, j) => j).sort((a, b) => (ham[b] - taban[b]) - (ham[a] - taban[a]));
    for (const j of sira.slice(0, Math.max(kalan, 0))) taban[j] += 1;
    items.forEach((it, j) => { it.tahmin = it.token; it.token = taban[j]; });
    return "olcek";
  }

  const KREDI_USD = 0.01;

  // Açıklaması olan hook türleri (locales: hook.desc.<tür>)
  const HOOK_ACIKLAMA = new Set(["sessionStart", "userPromptSubmitted", "userPromptTransformed", "preToolUse", "postToolUse",
    "postToolUseFailure", "preMcpToolCall", "agentStop", "subagentStart", "subagentStop", "errorOccurred"]);

  // Subagent modelinin nereden seçildiği (locales: subagent.modelSource.<kaynak>)
  const MODEL_SECIMI = new Set(["agent_definition_default", "session_inheritance"]);
  const modelSecimi = (mss) => (MODEL_SECIMI.has(mss) ? M("subagent.modelSource." + mss) : null);

  /** Yan modelin fiyatı, model.turn_started.modelInfo.billing.token_prices'tan (logdaki değerler aynen). */
  function yanFiyat(ts) {
    const tp = g(veya(g(veya(g(veya(g(ts, "modelInfo"), {}), "billing"), {}), "token_prices"), {}), "default");
    if (!isDict(tp)) return [];
    const adlar = ["input_price", "output_price", "cache_read_price", "cache_write_price"];
    // Fiyat logdaki yazımıyla (30000.0 gibi) parametre olur; şablon ondalık ayırıcıyı dile göre yazar
    const deger = (v) => (typeof v === "number" || v instanceof PyFloat ? M("common.number", { n: S(v) }) : S(v));
    const satir = adlar.filter((k) => own(tp, k)).map((k) => [M("side.price." + k), deger(g(tp, k))]);
    if (!satir.length) return [];
    if (adlar.filter((k) => own(tp, k)).every((k) => fl(g(tp, k)) === 0 || g(tp, k) === false)) {
      satir.push([M("side.price.result"), M("side.price.allZero")]);
    }
    return [{ tur: "ozet", etiket: M("side.price.title"), satirlar: satir }];
  }

  /** Bir agent'ın LLM turları: [[turn_start, [mesajlar], turn_end|null], ...] */
  function turlar(evs) {
    const out = [];
    for (const e of evs) {
      if (e.type === "assistant.turn_start") out.push([e, [], null]);
      else if (e.type === "assistant.message" && out.length && out[out.length - 1][2] === null) out[out.length - 1][1].push(e);
      else if (e.type === "assistant.turn_end" && out.length && out[out.length - 1][2] === null) out[out.length - 1][2] = e;
    }
    return out;
  }

  /** Bir turun mesajlarını tek yanıtta toplar: [araç istekleri, son metin, düşünce özetleri] */
  function birlesik(msgs) {
    const reqs = [];
    for (const m of msgs) reqs.push(...veya(g(m.data, "toolRequests"), []));
    let metin = "";
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (dogru(g(msgs[i].data, "content"))) { metin = msgs[i].data.content; break; }
    }
    const dusunce = msgs.filter((m) => dogru(g(m.data, "reasoningText"))).map((m) => m.data.reasoningText).join("\n\n");
    return [reqs, metin, dusunce];
  }

  function uret(events, aylikKredi = null, secenek = {}) {
    if (secenek && typeof secenek.home === "string") HOME = secenek.home;
    const prompts = promptlaraBol(events);
    const idx = new Map();
    events.forEach((e, i) => idx.set(e, i));
    const I = (e) => idx.get(e);
    const anaTum = events.filter((e) => !dogru(g(e, "agentId")));
    const usageAll = anaTum.filter((e) => e.type === "session.usage_record");
    const toolTabanlari = anaTum.filter((e) => e.type === "session.tool_baseline").map((e) => [I(e), e.data]);

    function toolListesi(konum) {
      let d = null;
      for (let j = toolTabanlari.length - 1; j >= 0; j--) {
        if (toolTabanlari[j][0] < konum) { d = toolTabanlari[j][1]; break; }
      }
      if (!dogru(d)) return null;
      const tl = veya(g(d, "tools"), []);
      return { yuklu: tl.filter((t) => !dogru(g(t, "deferred"))).map((t) => t.name), ertelenen: tl.filter((t) => dogru(g(t, "deferred"))).map((t) => t.name) };
    }

    const sm = anaTum.find((e) => e.type === "system.message") || null;
    const smText = sm ? g(sm.data, "content", "") || "" : "";
    const first = usageAll.length ? usageAll[0].data.usage : {};
    const fu = anaTum.find((e) => e.type === "user.message");
    const firstUser = fu ? g(fu.data, "transformedContent", "") || "" : "";
    const sysTokRaw = g(first, "inputTokens", 0) - g(first, "toolTokenCount", 0);
    const ratio = smText ? (L(smText) + L(firstUser)) / Math.max(sysTokRaw, 1) : 4.0;
    const tok = (chars) => yuvarla(chars / ratio);
    const bolumler = (txt, tk) => (txt ? sistemBolumleri(txt).sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ ad: n, token: tk(c) })) : []);
    const sysSections = bolumler(smText, tok);

    const amr = events.find((e) => e.type === "session.auto_mode_resolved");
    const model = amr ? g(amr.data, "chosenModel") : "LLM";
    let cwd = "";
    for (const e of events) {
      if (e.type === "session.start" || e.type === "session.resume") {
        const ctx = veya(g(e.data, "context"), {});
        cwd = g(ctx, "cwd", cwd);
      }
    }

    // Harness'ın kendisinin eklediği araç çağrıları (bildirimden sonra, LLM turu dışında)
    const sentetik = new Set();
    let acik = false, bildirimVar = false;
    for (const e of anaTum) {
      const t = e.type;
      if (t === "assistant.turn_start") { acik = true; bildirimVar = false; }
      else if (t === "assistant.turn_end") acik = false;
      else if (t === "system.notification") bildirimVar = true;
      else if (t === "assistant.message" && !acik && bildirimVar) sentetik.add(e);
    }

    const execName = new Map();
    for (const e of events) if (e.type === "tool.execution_start") execName.set(e.data.toolCallId, g(e.data, "toolName"));
    const execAdi = (id) => (execName.has(id) ? execName.get(id) : "tool");

    // Aynı skill ikinci kez yüklenince log içeriği yeniden yazmaz (skill.invoked_ref: yalnızca contentId ve
    // contentLength). İçerik, aynı ad ve uzunluktaki önceki skill.invoked'dan alınır.
    const skillIcerik = new Map();
    for (const e of events) {
      if (e.type === "skill.invoked") {
        const c = g(e.data, "content", "") || "";
        const anahtar = S(g(e.data, "name")) + "\u0000" + L(c);
        if (!skillIcerik.has(anahtar)) skillIcerik.set(anahtar, c);
      }
    }

    function konusma(evs_, tk) {
      const conv = [];
      for (const e of evs_) {
        const d = g(e, "data", {}), t = e.type;
        const i = I(e);
        if (t === "user.message") {
          conv.push([i, {
            rol: "user", baslik: M(dogru(g(e, "agentId")) ? "context.msg.task" : "context.msg.user"),
            metin: kes(g(d, "content", "")), tam: kes(g(d, "transformedContent", "")),
            token: tk(L(veya(g(d, "transformedContent", ""), g(d, "content", "")) || "")),
          }]);
        } else if (t === "assistant.message") {
          const kim = sentetik.has(e) ? "harness" : "llm";
          for (const r of veya(g(d, "toolRequests"), [])) {
            const a = argsStr(g(r, "arguments"));
            conv.push([i, { rol: "assistant", baslik: M("context.msg.toolCall", { by: kim, name: S(r.name) }), metin: kes(a, 1500), token: tk(L(a)) }]);
          }
          if (dogru(g(d, "content"))) conv.push([i, { rol: "assistant", baslik: M("context.msg.llmReply"), metin: kes(d.content), token: tk(L(d.content)) }]);
        } else if (t === "tool.execution_complete") {
          const res = g(veya(g(d, "result"), {}), "content", "") || "";
          conv.push([i, { rol: "tool", baslik: M("context.msg.toolResult", { name: S(execAdi(d.toolCallId)) }), metin: kes(res), token: tk(L(res)) }]);
        } else if (t === "skill.invoked") {
          const c = g(d, "content", "") || "";
          conv.push([i, { rol: "skill", baslik: M("context.msg.skill", { name: S(g(d, "name")) }), metin: kes(c), token: tk(L(c)), seviye: 4 }]);
        } else if (t === "skill.invoked_ref") {
          const n = veya(g(d, "contentLength"), 0);
          const anahtar = S(g(d, "name")) + "\u0000" + fl(n);
          const metin = skillIcerik.has(anahtar) ? kes(skillIcerik.get(anahtar))
            : M("context.msg.skillNotRewritten", { n: fl(n), id: S(g(d, "contentId", "?")) });
          conv.push([i, { rol: "skill", baslik: M("context.msg.skillAgain", { name: S(g(d, "name")) }), metin, token: tk(fl(n)), seviye: 4 }]);
        } else if (t === "system.notification") {
          const c = g(d, "content", "") || "";
          conv.push([i, { rol: "user", baslik: M("context.msg.notification"), metin: kes(c), token: tk(L(c)) }]);
        }
      }
      return conv;
    }

    const convAna = konusma(anaTum, tok);
    const sifreliAna = anaTum.filter((e) => e.type === "assistant.message" && sifreliDusunce(e.data)).map(I);

    function baglamKur(u, conv, sifreliIdx, cut, since, sistemTok, sistemBol) {
      const items = conv.filter(([i]) => i < cut).map(([i, it]) => Object.assign({}, it, { yeni: i > since }));
      const tin = g(u, "inputTokens", 0);
      const toolsTok = g(u, "toolTokenCount", 0);
      const histTok = Math.max(tin - toolsTok - sistemTok, 0);
      const olcekli = olcekle(items, histTok, sifreliIdx.filter((i) => i < cut).length);
      return {
        tur: "baglam", toplam: tin, onbellek: g(u, "cacheReadTokens", 0), araclar: toolsTok,
        arac_sayisi: g(u, "availableToolCount", 0), sistem: sistemTok, sistem_bolumleri: sistemBol,
        gecmis: histTok, ogeler: items, olcekli,
        yazilan: g(u, "cacheWriteTokens"), onbellek_ttl: g(u, "cacheTtlSeconds"),
        sinir: g(u, "maxPromptTokens"),
        kredi: kredi(u),
      };
    }

    const out = [];
    const uyarilar = [];
    prompts.forEach((p, pi) => {
      const pn = pi + 1;
      let evs = p.events;
      const rs = [];
      evs.forEach((e, i) => { if ((e.type === "session.start" || e.type === "session.resume") && !dogru(g(e, "agentId"))) rs.push(i); });
      if (rs.length) evs = evs.slice(rs[rs.length - 1]);
      const ana = evs.filter((e) => !dogru(g(e, "agentId")));
      const altEv = new Map();
      for (const e of evs) {
        const aid = g(e, "agentId");
        if (dogru(aid)) { if (!altEv.has(aid)) altEv.set(aid, []); altEv.get(aid).push(e); }
      }
      const user = p.user.data;
      const userI = I(p.user);
      const steps = [];
      const kur = [userI];

      function add(frm, to, seviye, etiket, baslik, aciklama, detay = null, tur = "normal", k = null) {
        steps.push({ from: frm, to, seviye, etiket, baslik, aciklama, detay: veya(detay, []), tur, _k: k === null || k === undefined ? kur[0] : k });
        return steps[steps.length - 1];
      }

      const hookEnd = new Map();
      for (const e of evs) if (e.type === "hook.end") hookEnd.set(e.data.hookInvocationId, e.data);
      const gosterilenHook = new Set();

      function hookStep(e, k = null) {
        const d = e.data;
        gosterilenHook.add(d.hookInvocationId);
        const he = hookEnd.has(d.hookInvocationId) ? hookEnd.get(d.hookInvocationId) : {};
        const ht = d.hookType;
        const outp = veya(g(he, "output"), {});
        const girdi = {};
        for (const [k_, v] of Object.entries(g(d, "input", {}) || {})) {
          if (!["sessionId", "timestamp", "cwd", "transcriptPath"].includes(k_)) girdi[k_] = v;
        }
        const det = [{ etiket: M("hook.input"), metin: kes(pyJson(girdi, 2), 1500) }];
        if (dogru(outp)) det.push({ etiket: M("hook.output"), metin: kes(pyJson(outp, 2), 1500), vurgu: true });
        const alt = dogru(g(e, "agentId"));
        add("cli", "hooks", 5, M("hook.label", { type: S(ht), sub: alt }), M("hook.title", { type: S(ht), sub: alt }),
          M("hook.text", { desc: HOOK_ACIKLAMA.has(ht) ? M("hook.desc." + ht) : "", added: dogru(g(outp, "additionalContext")) }),
          det, "hook", k);
      }

      const kendiYaDaPrompt = (e) => Math.max(I(e), userI);

      // 1) prompt
      const eklenen = strip(String(g(user, "transformedContent", "") || "").split(String(g(user, "content", "") || "")).join(""));
      let det = [{ etiket: M("prompt.typed"), metin: kes(g(user, "content", "")), vurgu: true }];
      if (eklenen) det.push({ etiket: M("prompt.added"), metin: kes(eklenen), seviye: 3 });
      for (const e of ana) {
        if (e.type === "hook.start" && e.data.hookType === "sessionStart") hookStep(e, I(e) > userI ? kendiYaDaPrompt(e) : userI - 0.5);
      }
      add("user", "cli", 1, M("prompt.label"), M("prompt.title"),
        M("prompt.text", { quote: kisalt(g(user, "content", ""), 120) }), det, "ana");
      for (const e of ana) {
        if (e.type === "hook.start" && (e.data.hookType === "userPromptSubmitted" || e.data.hookType === "userPromptTransformed")) hookStep(e, kendiYaDaPrompt(e));
      }

      // yan model
      const snap = evs.find((e) => e.type === "model.messages_snapshot");
      if (snap) {
        const msgs = g(snap.data, "messages", []) || [];
        const smm = msgs.find((m) => g(m, "role") === "system");
        const sm0 = smm ? g(smm, "content", "") : "";
        const resp = evs.find((e) => e.type === "model.response");
        let rtxt = "";
        if (resp) {
          const ham = veya(g(resp.data, "response"), veya(g(resp.data, "output"), ""));
          const icerik = isDict(ham) ? g(ham, "content") : typeof ham === "string" ? ham : null;
          if (typeof icerik === "string" && strip(icerik)) {
            try { rtxt = pyJson(JSON.parse(icerik), 2); } catch (_) { rtxt = icerik; }
            rtxt = kes(rtxt, 1200);
          } else {
            rtxt = dilim(pyJson(ham), 0, 600);
          }
        }
        const tse = evs.find((e) => e.type === "model.turn_started");
        const ts = tse ? tse.data : {};
        const smodel = dogru(g(ts, "model")) ? S(g(ts, "model")) : M("side.smallModel");
        add("cli", "side", 5, M("side.label", { model: smodel }), M("side.title", { model: smodel }), M("side.text"),
          [{ etiket: M("side.task"), metin: kes(sm0, 1200) }].concat(rtxt ? [{ etiket: M("common.reply"), metin: rtxt }] : []).concat(yanFiyat(ts)),
          "llm").model = smodel;
      }

      // 2) LLM turları (ana agent)
      const turListesi = turlar(ana);
      const usage = ana.filter((e) => e.type === "session.usage_record");
      const starts = new Map(), comps = new Map(), altAgent = new Map(), insanCevap = new Map();
      for (const e of evs) {
        if (e.type === "tool.execution_start") starts.set(e.data.toolCallId, e.data);
        else if (e.type === "tool.execution_complete") comps.set(e.data.toolCallId, e);
        else if (e.type === "subagent.started") altAgent.set(g(e.data, "toolCallId"), e);
      }
      const ext = new Set();
      for (const e of ana) {
        if (e.type === "external_tool.requested") ext.add(g(e.data, "toolCallId"));
        else if (e.type === "human_response.recorded") insanCevap.set(g(e.data, "toolCallId"), e.data);
      }
      const skills = ana.filter((e) => e.type === "skill.invoked").map((e) => e.data);
      const agentStop = ana.filter((e) => e.type === "hook.start" && e.data.hookType === "agentStop").map(I);
      const toolHooks = new Map();
      const hookEkle = (cid, e) => { if (!toolHooks.has(cid)) toolHooks.set(cid, []); toolHooks.get(cid).push(e); };
      for (const e of ana) {
        if (e.type === "hook.start" && ["preToolUse", "postToolUse", "preMcpToolCall"].includes(e.data.hookType)) {
          const inp = g(e.data, "input", {}) || {};
          const tcs = g(inp, "toolCalls", []) || [];
          const cid = veya(g(inp, "toolCallId"), tcs.length ? g(tcs[0], "id") : null);
          hookEkle(cid === undefined ? null : cid, e);
        }
      }
      const mcpIds = [...starts].filter(([, d]) => dogru(g(d, "mcpServerName"))).map(([c]) => c);
      const kimliksiz = toolHooks.get(null) || [];
      toolHooks.delete(null);
      for (const e of kimliksiz) {
        let best = null, bestUz = Infinity;
        for (const c of mcpIds) {
          const x = evs.find((x) => x.type === "tool.execution_start" && x.data.toolCallId === c);
          const uz = Math.abs(I(e) - I(x));
          if (uz < bestUz) { bestUz = uz; best = c; }
        }
        if (dogru(best)) hookEkle(best, e);
      }

      function aracAdimlari(r, kaynak = "cli", sev = 2, cliIstedi = false) {
        const a = argsStr(g(r, "arguments"));
        const cid = r.toolCallId;
        const hooks = (toolHooks.get(cid) || []).slice().sort((x, y) => I(x) - I(y));
        for (const h of hooks) if (h.data.hookType !== "postToolUse") hookStep(h);
        const sd = starts.has(cid) ? starts.get(cid) : {};
        const sub = altAgent.get(cid);
        const soru = insanCevap.has(cid) || r.name === "ask_user";
        let tgt, tlabel, acik;
        if (soru) {
          tgt = "user"; tlabel = M("tool.ask.label");
          acik = M("tool.ask.text");
        } else if (sub) {
          const sd_ = sub.data;
          tgt = "agent"; tlabel = veya(g(sd_, "agentDisplayName"), veya(g(sd_, "agentName"), r.name));
          acik = M("tool.subagent.text", { name: S(tlabel), type: S(g(sd_, "agentName", "?")),
            task: dogru(g(sd_, "agentDescription")) ? M("tool.subagent.task", { task: kisalt(sd_.agentDescription, 160) }) : "" });
        } else if (r.name === "read_agent" || r.name === "write_agent" || r.name === "list_agents") {
          tgt = "agent"; tlabel = r.name;
          acik = M("tool.agentTool." + r.name);
        } else if (dogru(g(sd, "mcpServerName"))) {
          tgt = "mcp"; tlabel = veya(g(sd, "mcpToolName"), r.name);
          acik = M("tool.mcp.text", { server: S(sd.mcpServerName), transport: S(g(sd, "mcpTransport", "?")) });
        } else if (ext.has(cid)) {
          tgt = "host"; tlabel = r.name;
          acik = M("tool.host.text", { search: r.name === "tool_search_tool" });
        } else {
          tgt = "tools"; tlabel = r.name;
          acik = M(r.name === "skill" ? "tool.builtin.skill" : "tool.builtin.text");
        }
        if (!starts.has(cid)) {
          add(kaynak, tgt, sev, M("tool.notRun.label", { name: ad(tlabel) }), M("tool.notRun.title", { name: ad(tlabel) }),
            M("tool.notRun.text"), [{ etiket: M("tool.notRun.args"), metin: kes(a, 1500) }], "arac");
          return;
        }
        if (cliIstedi) {
          tlabel = M("tool.harness.label", { name: ad(tlabel) });
          acik = M("tool.harness.text");
        }
        add(kaynak, tgt, sev, tlabel, M(cliIstedi ? "tool.harness.title" : "tool.run.title", { name: ad(tlabel) }), acik,
          [{ etiket: M("tool.run.args"), metin: kes(a, 1500) }], "arac");
        let c = comps.get(cid);
        if (c === undefined || c === null) {
          add(tgt, kaynak, sev, M("tool.noResult.label"), M("tool.noResult.title"), M("tool.noResult.text"), [], "donus");
        } else {
          c = c.data;
          const res = g(veya(g(c, "result"), {}), "content", "") || "";
          const hata = g(c, "success") === false;
          const arkaPlan = !!sub && String(res).startsWith("Agent started in background");
          if (arkaPlan) {
            add(tgt, kaynak, sev, M("tool.background.label"), M("tool.background.title"), M("tool.background.text"),
              [{ etiket: M("tool.returned"), metin: kes(res), vurgu: true }], "donus");
          } else {
            const tur = hata ? "error" : soru ? "answer" : "result";
            add(tgt, kaynak, sev, M(`tool.${tur}.label`), M(`tool.${tur}.title`), M(hata ? "tool.error.text" : "tool.result.text"),
              [{ etiket: M("tool.returned"), metin: kes(res), vurgu: true }], "donus");
          }
        }
        if (r.name === "skill") {
          const args = g(r, "arguments");
          let sk;
          if (isDict(args)) {
            const aranan = g(veya(args, {}), "skill");
            sk = skills.find((s_) => g(s_, "name") === aranan);
            if (sk === undefined) sk = skills.length ? skills[0] : null;
          } else sk = skills.length ? skills[0] : null;
          if (dogru(sk)) {
            const path = g(sk, "path", "") || "";
            const rel = cwd && path.startsWith(cwd) ? goreliYol(path, cwd) : temizle(path);
            const icerik = g(sk, "content", "") || "";
            add("cli", "skill", 4, M("skill.read.label"), M("skill.read.title", { path: rel }), M("skill.read.text"),
              [{ etiket: M("skill.read.file"), metin: rel }], "arac");
            add("skill", "cli", 4, M("skill.content.label"), M("skill.content.title"),
              M("skill.content.text", { chars: L(icerik), tokens: tok(L(icerik)) }),
              [{ etiket: M("skill.content.file"), metin: kes(icerik, 2500) }], "donus");
          }
        }
        for (const h of hooks) if (h.data.hookType === "postToolUse") hookStep(h);
      }

      let sonMetin = "";
      const sistemTok = sysSections.reduce((t, s_) => t + s_.token, 0);
      turListesi.forEach(([tsr, msgs, tend], ci) => {
        kur[0] = I(tsr);
        const u = ci < usage.length ? usage[ci].data.usage : {};
        const since = ci > 0 ? I(turListesi[ci - 1][0]) : userI - 1;
        const baglam = baglamKur(u, convAna, sifreliAna, I(tsr), since, sistemTok, sysSections);
        const tl = toolListesi(ci < usage.length ? I(usage[ci]) : tend ? I(tend) : I(tsr));
        if (tl) baglam.tool_listesi = tl;
        const nNew = baglam.ogeler.filter((it) => it.yeni).length;
        const cagriModeli = veya(g(u, "modelDisplayName"), veya(g(u, "model"), model !== "LLM" ? model : null));
        const adim = add("cli", "llm", 1, M("llm.call.label", { n: ci + 1 }), M("llm.call.title", { n: ci + 1 }),
          M("llm.call.text", { memory: !!(ci || pn > 1), first: !ci, new: nNew }), [baglam], "llm");
        if (dogru(cagriModeli)) adim.model = cagriModeli;
        const [reqs, text, reasoning] = birlesik(msgs);
        const outTok = g(u, "outputTokens", 0);
        if (reqs.length) {
          for (const r of reqs) {
            const d2 = [{ etiket: M("llm.toolCall.request"), metin: pyJson({ tool: r.name, arguments: g(r, "arguments") }, 2), vurgu: true }];
            if (reasoning) d2.unshift({ etiket: M("llm.reasoning"), metin: kes(reasoning, 1500), seviye: 3 });
            add("llm", "cli", 2, M("llm.toolCall.label", { name: S(r.name) }), M("llm.toolCall.title", { name: S(r.name) }),
              M("llm.toolCall.text"), d2, "donus");
            aracAdimlari(r);
          }
        } else {
          sonMetin = text || sonMetin;
          const d2 = [{ etiket: M("llm.reply.reply"), metin: kes(text), vurgu: true }];
          if (reasoning) d2.unshift({ etiket: M("llm.reasoning"), metin: kes(reasoning, 1500), seviye: 3 });
          add("llm", "cli", 1, M("llm.reply.label"), M("llm.reply.title"), M("llm.reply.text", { tokens: outTok }), d2, "donus");
          const bitis = tend ? I(tend) : I(tsr);
          const sonraki = ci + 1 < turListesi.length ? I(turListesi[ci + 1][0]) : null;
          if (sonraki !== null && agentStop.some((a_) => bitis <= a_ && a_ < sonraki)) {
            add("cli", "user", 1, M("llm.interim.label"), M("llm.interim.title"), M("llm.interim.text"),
              [{ etiket: M("common.shownReply"), metin: kes(text) }], "ana");
          }
        }
      });

      // 3) Alt agent'lar
      let nAltLlm = 0;
      for (const [aid, aev] of altEv) {
        const bas = aev.find((e) => e.type === "subagent.started");
        const bd = bas ? bas.data : {};
        const ad = veya(g(bd, "agentDisplayName"), veya(g(bd, "agentName"), "subagent"));
        const ayar = {};
        for (const e of aev) {
          if (e.type === "subagent.configured" || e.type === "subagent.selected" || e.type === "session.model_change") Object.assign(ayar, e.data);
        }
        const gorev = aev.find((e) => e.type === "user.message") || null;
        const asme = aev.find((e) => e.type === "system.message");
        const aSm = asme ? g(asme.data, "content", "") || "" : "";
        const aUsage = aev.filter((e) => e.type === "session.usage_record");
        let aRatio = ratio;
        if (aUsage.length && aSm) {
          const u0 = aUsage[0].data.usage;
          const gd = gorev ? g(gorev, "data", {}) : {};
          const gLen = gorev ? L(veya(g(gd, "transformedContent", ""), g(gd, "content", "")) || "") : 0;
          aRatio = (L(aSm) + gLen) / Math.max(g(u0, "inputTokens", 0) - g(u0, "toolTokenCount", 0), 1);
        }
        const aTok = (chars) => yuvarla(chars / aRatio);
        const aBol = bolumler(aSm, aTok);
        const aConv = konusma(aev, aTok);
        const aSifreli = aev.filter((e) => e.type === "assistant.message" && sifreliDusunce(e.data)).map(I);
        let istenen;
        if (gorev) {
          let gercek = null;
          for (const e of aUsage) {
            const uu = g(e.data, "usage");
            if (dogru(uu)) { gercek = veya(g(uu, "modelDisplayName"), g(uu, "model")); break; }
          }
          istenen = veya(g(ayar, "model"), g(bd, "model", "?"));
          const satir = [[M("subagent.settings.type"), g(bd, "agentName", "?")], [M("subagent.settings.modelRequested"), istenen]];
          if (dogru(gercek) && gercek !== istenen) satir.push([M("subagent.settings.modelActual"), gercek]);
          if (dogru(g(ayar, "reasoningEffort"))) satir.push([M("subagent.settings.effort"), ayar.reasoningEffort]);
          if (dogru(g(bd, "modelSelectionSource"))) {
            const mss = bd.modelSelectionSource;
            satir.push([M("subagent.settings.modelSelection"), M("subagent.settings.modelSelectionValue", { source: S(mss), reason: modelSecimi(mss) || "?" })]);
          }
          add("cli", "agent", 4, M("subagent.task.label"), M("subagent.task.title", { name: S(ad) }), M("subagent.task.text"),
            [{ etiket: M("subagent.task.taskText"), metin: kes(g(gorev.data, "content", "")), vurgu: true },
              { tur: "ozet", etiket: M("subagent.settings.title"), satirlar: satir }], "arac", I(gorev));
        }
        const aTur = turlar(aev);
        const hatalar = aev.filter((e) => e.type === "session.error");
        aTur.forEach(([tsr, msgs, tend], ci) => {
          nAltLlm += 1;
          const ti = I(tsr);
          const u = ci < aUsage.length ? aUsage[ci].data.usage : null;
          let d3 = [];
          if (dogru(u)) {
            const since = ci > 0 ? I(aTur[ci - 1][0]) : gorev ? I(gorev) - 1 : -1;
            d3 = [baglamKur(u, aConv, aSifreli, ti, since, aTok(L(aSm)), aBol)];
          }
          const mdl = veya(g(veya(u, {}), "modelDisplayName"), g(veya(u, {}), "model"));
          const adim = add("agent", "llm", 4, M("subagent.llm.label", { n: ci + 1 }), M("subagent.llm.title", { n: ci + 1 }),
            M("subagent.llm.text", { model: dogru(mdl) ? M("subagent.llm.model", { model: S(mdl) }) : "", usage: dogru(u) }),
            d3, "llm", ti);
          if (dogru(mdl)) adim.model = mdl;
          else if (gorev && istenen !== "?") adim.model = M("model.requestedNotRun", { model: S(istenen) });
          const bitis = tend ? I(tend) : ti;
          for (const h of hatalar) {
            if (ti < I(h) && I(h) <= bitis + 2) {
              const hd = h.data;
              add("llm", "agent", 4, hataEtiketi(hd), M("error.title"),
                M("error.text", { code: S(g(hd, "errorCode", g(hd, "errorType", "?"))), sub: true }),
                [{ etiket: M("error.error"), metin: kes(g(hd, "message", "")), vurgu: true }], "donus", ti + 0.1);
            }
          }
          const [reqs, text] = birlesik(msgs);
          for (const r of reqs) {
            add("llm", "agent", 4, M("llm.toolCall.label", { name: S(r.name) }), M("subagent.toolCall.title", { name: S(r.name) }),
              M("subagent.toolCall.text"), [{ etiket: M("subagent.toolCall.request"), metin: pyJson({ tool: r.name, arguments: g(r, "arguments") }, 2) }], "donus", ti + 0.2);
            const c = comps.get(r.toolCallId);
            if (c !== undefined && c !== null) {
              const res = g(veya(g(c.data, "result"), {}), "content", "") || "";
              add("agent", "tools", 4, r.name, M("subagent.toolRun.title", { name: S(r.name) }), M("subagent.toolRun.text"),
                [{ etiket: M("tool.returned"), metin: kes(res, 1500) }], "arac", ti + 0.3);
            }
          }
          if (text) {
            add("llm", "agent", 4, M("llm.reply.label"), M("subagent.reply.title"), M("subagent.reply.text"),
              [{ etiket: M("common.reply"), metin: kes(text), vurgu: true }], "donus", ti + 0.4);
          }
        });
        for (const e of aev) {
          if (e.type === "subagent.failed") {
            const fd = e.data;
            const neden = modelSecimi(g(fd, "modelSelectionSource"));
            add("agent", "cli", 2, M("subagent.failed.label"), M("subagent.failed.title", { name: S(ad) }),
              M("subagent.failed.text", { model: neden ? M("subagent.failed.model", { model: S(g(fd, "model", "?")), reason: neden }) : "" }),
              [{ etiket: M("error.error"), metin: kes(g(fd, "error", "")), vurgu: true }], "donus", I(e));
          } else if (e.type === "subagent.completed") {
            const cd = e.data;
            const satir = [[M("subagent.done.duration"), M("subagent.done.seconds", { s: fl(g(cd, "durationMs", 0)) / 1000 })],
              [M("subagent.done.totalTokens"), M("common.integer", { n: fl(g(cd, "totalTokens", 0)) })],
              [M("subagent.done.toolCalls"), S(g(cd, "totalToolCalls", 0))]];
            const bildirim = ana.find((x) => x.type === "system.notification" && g(veya(g(x.data, "kind"), {}), "agentId") === aid) || null;
            const d4 = [{ tur: "ozet", etiket: M("subagent.done.summary"), satirlar: satir }];
            if (bildirim) d4.push({ etiket: M("subagent.done.notification"), metin: kes(g(bildirim.data, "content", "")), vurgu: true });
            add("agent", "cli", 2, M("subagent.done.label"), M("subagent.done.title", { name: S(ad) }),
              M("subagent.done.text", { notified: !!bildirim }), d4, "donus", I(e));
          }
        }
      }

      // Harness'ın kendisinin eklediği araç çağrıları
      for (const e of ana) {
        if (sentetik.has(e)) {
          kur[0] = I(e);
          for (const r of veya(g(e.data, "toolRequests"), [])) aracAdimlari(r, "cli", 2, true);
        }
      }

      // Ana akıştaki hatalar
      for (const e of ana) {
        if (e.type === "session.error") {
          const hd = e.data;
          add("llm", "cli", 2, hataEtiketi(hd), M("error.title"),
            M("error.text", { code: S(g(hd, "errorCode", g(hd, "errorType", "?"))), sub: false }),
            [{ etiket: M("error.error"), metin: kes(g(hd, "message", "")), vurgu: true }], "donus", I(e));
        }
      }

      // Kalan hook'lar kendi yerlerinde
      for (const e of evs) {
        if (e.type === "hook.start" && !gosterilenHook.has(e.data.hookInvocationId)) hookStep(e, I(e));
      }

      const nTools = [...comps.values()].filter((c) => !dogru(g(c, "agentId"))).length;
      const nLlm = turListesi.length;
      let son = sonMetin;
      if (!son) {
        bul: for (let a_ = turListesi.length - 1; a_ >= 0; a_--) {
          const ms = turListesi[a_][1];
          for (let b_ = ms.length - 1; b_ >= 0; b_--) {
            if (dogru(g(ms[b_].data, "content"))) { son = ms[b_].data.content; break bul; }
          }
        }
      }
      const sonDet = [{ etiket: M("common.shownReply"), metin: kes(son || "") }];
      const taninmayan = new Map();
      for (const e of evs) {
        const t = g(e, "type", "?");
        if (!BILINEN_OLAYLAR.has(t) && !BILINEN_ONEKLER.some((o) => String(t).startsWith(o))) {
          if (!taninmayan.has(t)) taninmayan.set(t, []);
          taninmayan.get(t).push(e);
        }
      }
      if (taninmayan.size) {
        for (const [t, v] of taninmayan) uyarilar.push([pn, t, v.length]);
        sonDet.push({
          tur: "ozet", seviye: 5, etiket: M("final.unknownEvents"),
          satirlar: [...taninmayan].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .map(([t, v]) => [S(t), M("final.unknownRow", { n: v.length, sample: kisalt(pyJson(g(v[0], "data", {})), 90) })]),
        });
      }
      // Prompt'un toplam maliyeti
      const tumUsage = evs.filter((e) => e.type === "session.usage_record");
      const nano = tumUsage.map((x) => g(veya(g(x.data.usage, "copilotUsage"), {}), "totalNanoAiu"));
      if (nano.some((n) => n !== null)) {
        const cps = events.filter((e) => e.type === "session.usage_checkpoint");
        let sonI = userI, varMi = false;
        for (const e of p.events) {
          if (!dogru(g(e, "agentId"))) { sonI = varMi ? Math.max(sonI, I(e)) : I(e); varMi = true; }
        }
        const sonra = cps.filter((c) => I(c) > sonI);
        const once = cps.filter((c) => I(c) < userI);
        let prem = null;
        if (sonra.length) {
          const a1 = veya(g(sonra[0].data, "totalPremiumRequests"), 0);
          const a0 = once.length ? veya(g(once[once.length - 1].data, "totalPremiumRequests"), 0) : 0;
          prem = a1 - a0;
          if (Number.isInteger(prem) && (a1 instanceof PyFloat || a0 instanceof PyFloat)) prem = new PyFloat(prem);
        }
        const toplamKredi = nano.reduce((t, n) => t + veya(n, 0), 0) / 1e9;
        const satirlar2 = [
          [M("cost.prompt.llmCalls"), M("cost.prompt.llmCallsValue", { n: nLlm, sub: nAltLlm })],
          [M("cost.prompt.total"), M("cost.prompt.totalValue", { credits: toplamKredi, usd: toplamKredi * KREDI_USD, sub: nAltLlm > 0 })],
          [M("cost.prompt.perCall"), M("cost.prompt.perCallValue", {
            list: nano.map((n, j) => M("cost.prompt.perCallItem", { credits: veya(n, 0) / 1e9, sub: dogru(g(tumUsage[j], "agentId")) })) })],
        ];
        if (dogru(aylikKredi)) {
          satirlar2.push([M("cost.prompt.monthly"), M("cost.prompt.monthlyValue", { percent: (100 * toplamKredi) / aylikKredi, allowance: aylikKredi })]);
        }
        if (prem !== null) satirlar2.push([M("cost.prompt.premium"), M("cost.prompt.premiumValue", { n: S(prem) })]);
        sonDet.push({ tur: "ozet", etiket: M("cost.prompt.title"), satirlar: satirlar2, seviye: 3 });
      }
      add("cli", "user", 1, M("final.label"), M("final.title"), M("final.summary", { llm: nLlm, sub: nAltLlm, tool: nTools }),
        sonDet, "ana", Infinity);
      let sonModel = null;
      for (const s_ of steps) {
        if (s_.to === "llm" && dogru(s_.model)) sonModel = s_.model;
        else if (s_.from === "llm" && dogru(sonModel) && !("model" in s_)) s_.model = sonModel;
      }
      steps.sort((a, b) => a._k - b._k);
      for (const s_ of steps) delete s_._k;
      out.push({ no: pn, metin: kisalt(g(user, "content", ""), 60), adimlar: steps, ozet: { llm: nLlm, arac: nTools } });
    });
    return { model, oran: yuvarlaN(ratio, 2), promptlar: out, uyarilar, aylik_kredi: aylikKredi === undefined ? null : aylikKredi, kredi_usd: KREDI_USD };
  }

  /** "2,5,7" ya da "3-6" → seçilen numaralardaki prompt'lar */
  function promptSec(promptlar, ifade) {
    const sec = new Set();
    for (let part of String(ifade).split(",")) {
      part = part.trim();
      if (part.indexOf("-") >= 0) {
        const [lo, hi] = part.split("-", 2).map((x) => parseInt(x, 10));
        for (let n = lo; n <= hi; n++) sec.add(n);
      } else if (part) sec.add(parseInt(part, 10));
    }
    return promptlar.filter((p) => sec.has(p.no));
  }

  /** --list çıktısı: oturumdaki prompt'lar */
  function listele(events) {
    return promptlaraBol(events).map((p, i) => {
      const ana = p.events.filter((e) => !dogru(g(e, "agentId")));
      const nLlm = ana.filter((e) => e.type === "assistant.turn_start").length;
      const nTool = ana.filter((e) => e.type === "tool.execution_start").length;
      const nAlt = p.events.filter((e) => dogru(g(e, "agentId")) && e.type === "assistant.turn_start").length;
      const [ilk, n] = ilkSatir(g(p.user.data, "content", ""), 70);
      return `${String(i + 1).padStart(3)}. ${ilk}${n ? ` (+${n} satır)` : ""}  ·  ${nLlm} LLM, ${nTool} tool` + (nAlt ? ` · subagent: ${nAlt} LLM` : "");
    });
  }

  /** Ev dizini verilmediğinde logdan tahmin eder (ham metin JSON kaçışlı olduğu için ters bölüler ikilidir). */
  function evDiziniBul(metin) {
    const m = /(\/Users\/[^\/"\\\s]+|\/home\/[^\/"\\\s]+|[A-Za-z]:\\\\Users\\\\[^\\"\s]+)(?:\/|\\\\)\.copilot/.exec(metin);
    return m ? m[1].split("\\\\").join("\\") : "";
  }

  const API = { oku, promptlaraBol, uret, kisalt, temizle, sistemBolumleri, skillGruplari, promptSec, listele, evDiziniBul, BILINEN_OLAYLAR };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else kok.CopilotAyristirici = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
