// Duman testi: demo log uçtan uca işleniyor mu, üretilen veri oynatıcının beklediği biçimde mi?
//
// Çalıştırma (repo kökünden):  node --test tests/
//
// Bağımlılık yok. Demo logu (examples/demo-events.jsonl) okur ama yeniden üretmez.
// Tarayıcıda çizilen şeyleri (harita okları, başlık taşması) denetlemez; onlar için
// AGENTS.md'deki tarayıcı adımlarına bakın.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const A = createRequire(import.meta.url)("../copilot_log_ayristirici.js");
const DEMO = join(KOK, "examples", "demo-events.jsonl");
const BEKLENEN = join(KOK, "examples", "demo-beklenen.json");
const SABLON = join(KOK, "copilot_player_template.html");
const AYRISTIRICI = join(KOK, "copilot_log_ayristirici.js");
const DIL_KLASORU = join(KOK, "locales");
const TURLER = new Set(["llm", "donus", "arac", "hook", "ana", "normal"]);

const oku = (yol) => readFileSync(yol, "utf8");
const DILLER = Object.fromEntries(readdirSync(DIL_KLASORU).filter((f) => f.endsWith(".json")).sort()
  .map((f) => [f.slice(0, -5), JSON.parse(oku(join(DIL_KLASORU, f)))]));
/** Şablondaki biçimleyici (<script id="bicim">), Node'da çalıştırılmış hali */
function bicimleyici() {
  const ortam = vm.createContext({ Intl });
  vm.runInContext(/<script id="bicim">\n([\s\S]*?)<\/script>/.exec(oku(SABLON))[1], ortam);
  return ortam.CopilotBicim;
}
const mesajMi = (x) => x !== null && typeof x === "object" && !Array.isArray(x) && typeof x.k === "string";
/** Verideki bütün mesaj nesneleri (parametrelerin içindekiler de) */
function mesajlar(veri) {
  const out = [];
  (function gez(x) {
    if (Array.isArray(x)) return x.forEach(gez);
    if (x === null || typeof x !== "object") return;
    if (mesajMi(x)) out.push(x);
    Object.values(x).forEach(gez);
  })(veri);
  return out;
}
/** Dil dosyasının yaprak anahtarları: "a.b.c" → metin */
function yapraklar(o, on = "", out = new Map()) {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string") out.set(on + k, v);
    else yapraklar(v, on + k + ".", out);
  }
  return out;
}
const yakin = (a, b, delta, mesaj) => assert.ok(Math.abs(a - b) <= delta, `${mesaj ?? ""} ${a} ≉ ${b} (±${delta})`);
const veriUret = () => JSON.parse(JSON.stringify(A.uret(A.oku(oku(DEMO)), null, { home: homedir() })));
const temizOrtam = () => { const d = mkdtempSync(join(tmpdir(), "oynatici-test-")); return [d, () => rmSync(d, { recursive: true, force: true })]; };

/** Şablondaki ORDER listesi ve LANES / HARITA tablolarının anahtarları. */
function sablonSutunlari(t = oku(SABLON)) {
  const order = [.../"(\w+)"/g[Symbol.matchAll](/const ORDER = \[(.*?)\];/.exec(t)[1])].map((m) => m[1]);
  const anahtarlar = (ad) => {
    const govde = new RegExp(`const ${ad} = \\{([\\s\\S]*?)\\n\\};`).exec(t)[1];
    // Anahtar satır başında ya da virgülden sonra gelir; LANES içindeki ad:[…] gibi alanlar sayılmaz
    const duz = govde.replace(/\{[^{}]*\}/g, "{}");
    return new Set([...duz.matchAll(/(?:^|,)\s*(\w+):\s*[[{]/gm)].map((m) => m[1]));
  };
  return [order, anahtarlar("LANES"), anahtarlar("HARITA")];
}

describe("Demo verisi", () => {
  const veri = veriUret();
  const adimlar = veri.promptlar.flatMap((p) => p.adimlar);
  const baglamlar = adimlar.flatMap((s) => s.detay.filter((b) => b.tur === "baglam").map((b) => [s, b]));

  test("kayıtlı beklenen çıktıyla aynı", () => {
    // Ayrıştırıcıda bilerek bir şey değiştirdiyseniz: node copilot_log_player.mjs examples/demo-events.jsonl --json --guzel > examples/demo-beklenen.json
    assert.deepEqual(veri, JSON.parse(oku(BEKLENEN)));
  });

  test("prompt sayısı ve uyarı", () => {
    assert.equal(veri.promptlar.length, 4);
    assert.deepEqual(veri.uyarilar, [], "demo logda tanınmayan olay olmamalı");
  });

  test("adım alanları", () => {
    const [order] = sablonSutunlari();
    for (const s of adimlar) {
      assert.ok(order.includes(s.from), s.etiket);
      assert.ok(order.includes(s.to), s.etiket);
      assert.ok(s.seviye >= 1 && s.seviye <= 5, s.etiket);
      assert.ok(TURLER.has(s.tur), s.etiket);
      assert.ok(mesajMi(s.etiket) || (typeof s.etiket === "string" && s.etiket.trim()), "etiket bir mesaj nesnesi ya da boş olmayan metin olmalı");
      assert.ok(!("_k" in s), "sıralama anahtarı veriye sızmamalı");
    }
  });

  test("her prompt yanıtla biter", () => {
    for (const p of veri.promptlar) {
      const son = p.adimlar.at(-1);
      assert.deepEqual([son.from, son.to, son.etiket], ["cli", "user", { k: "final.label" }], p.no);
    }
  });

  test("LLM adımlarında model", () => {
    for (const s of adimlar) {
      if (s.to === "llm" || s.to === "side" || s.from === "llm") assert.ok(s.model, `LLM'e giden ve LLM'den dönen her adım modeli taşımalı: ${s.etiket}`);
    }
  });

  test("context toplamı ölçülenle tutarlı", () => {
    // Mesajların (görünmeyen kısım dahil) token toplamı ölçülen konuşma token'ına eşit olmalı
    for (const [s, b] of baglamlar) {
      assert.equal(b.sistem + b.araclar + b.gecmis, b.toplam, s.etiket);
      yakin(b.ogeler.reduce((t, o) => t + o.token, 0), b.gecmis, b.ogeler.length, s.etiket);
    }
  });

  test("context window sınırı", () => {
    // Her çağrı logdaki maxPromptTokens'ı taşır; ana model ve subagent'ın sınırı ayrı
    assert.ok(baglamlar.length);
    for (const [, b] of baglamlar) assert.ok(b.sinir && b.toplam <= b.sinir);
    assert.ok(new Set(baglamlar.map(([, b]) => b.sinir)).size > 1, "subagent'ın sınırı ana modelinkinden ayrı görünmeli");
  });

  test("tool listesi", () => {
    // session.tool_baseline yalnızca ana agent'ın çağrılarına bağlanır; demoda ui-docs tool'ları ertelenir
    const altMi = (s) => s.etiket.k.startsWith("subagent.");
    const ana = baglamlar.filter(([s]) => !altMi(s)).map(([, b]) => b);
    assert.ok(ana.length && ana.every((b) => b.tool_listesi));
    assert.ok(!baglamlar.some(([s, b]) => altMi(s) && b.tool_listesi));
    const tl = ana[0].tool_listesi;
    assert.ok(tl.yuklu.includes("tool_search_tool"));
    assert.ok(tl.ertelenen.includes("ui-docs-search-components"));
    assert.equal(tl.yuklu.length, ana[0].arac_sayisi, "context'teki tool sayısı availableToolCount ile aynı olmalı");
  });

  test("skill listesi kaynağa göre", () => {
    // <location> varsa skill listesi kaynağa göre bölünür; satırların toplamı bloğun uzunluğudur
    const sk = (ad, konum = "") => `<skill>\n<name>${ad}</name>\n<description>d</description>\n${konum}</skill>`;
    const blok = "<available_skills>\n" + [sk("a", "<location>project</location>\n"), sk("b", "<location>plugin</location>\n"),
      sk("c", "<location>project</location>\n")].join("\n") + "\n</available_skills>";
    const g = A.skillGruplari(blok);
    const grup = (konum, n) => ({ k: "system.skillListGroup", p: { location: { k: "system.location." + konum }, n } });
    assert.deepEqual(g.map(([ad]) => ad), [grup("project", 2), grup("plugin", 1)]);
    assert.equal(g.reduce((t, [, c]) => t + c, 0), blok.length);
    const eski = "<available_skills>\n" + sk("a") + "\n</available_skills>";
    assert.deepEqual(A.skillGruplari(eski), [[{ k: "system.skillList", p: { n: 1 } }, eski.length]]);
    const adlar = baglamlar[0][1].sistem_bolumleri.map((x) => x.ad);
    assert.ok(adlar.some((x) => JSON.stringify(x) === JSON.stringify(grup("project", 4))));
    assert.ok(adlar.some((x) => JSON.stringify(x) === JSON.stringify(grup("plugin", 1))));
  });

  test("maliyet satırları toplamla tutarlı", () => {
    // Token türü satırlarının tutarı logdaki totalNanoAiu'ya eşit olmalı (tamsayıya yuvarlama payı ile)
    const krediler = baglamlar.map(([, b]) => b).filter((b) => b.kredi);
    assert.ok(krediler.length);
    for (const b of krediler) yakin(b.kredi.satirlar.reduce((t, r) => t + r.tutar, 0), b.kredi.toplam, b.kredi.satirlar.length);
    // Demo, cache'e yazma ücreti 0 olan bir model de içerir (subagent): şablon bunu ayrı anlatır
    const ucretsiz = krediler.filter((b) => b.kredi.satirlar.some((r) => r.tip === "cache_write" && r.birim === 0));
    assert.ok(ucretsiz.length, "yazma ücreti 0 olan çağrı yok");
    assert.ok(ucretsiz.some((b) => b.onbellek > 0), "ücretsiz yazmalı modelin sonraki çağrısı cache'ten okumalı");
  });
});

describe("Şablon", () => {
  test("her sütunun adı ve harita konumu var", () => {
    const [order, lanes, harita] = sablonSutunlari();
    assert.deepEqual(new Set(order), lanes, "ORDER ile LANES aynı sütunları içermeli");
    assert.deepEqual(new Set(order), harita, "yeni sütun eklenince HARITA'ya da konum verin");
  });

  test("uçtan uca HTML", () => {
    const [d, sil] = temizOrtam();
    try {
      const cikti = join(d, "demo.html");
      const r = spawnSync(process.execPath, [join(KOK, "copilot_log_player.mjs"), DEMO, "-o", cikti], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      const html = oku(cikti);
      assert.ok(!html.includes("/*__DATA__*/null"), "veri şablona gömülmeli");
      const m = /const DATA = (\{.*?\}) \|\| olaylardanVeri\(\);\n/s.exec(html);
      assert.ok(m);
      assert.equal(JSON.parse(m[1]).promptlar.length, 4);
      const dl = /<script type="application\/json" id="diller">\n(.*)\n<\/script>/.exec(html);
      assert.ok(dl, "dil dosyaları gömülmeli");
      assert.deepEqual(JSON.parse(dl[1]), DILLER);
      for (const blok of [m[1], dl[1]]) assert.ok(!/<\/script|<!--/i.test(blok), "gömülen blokta script bitişi ya da HTML yorumu olmamalı");
    } finally {
      sil();
    }
  });

  test("--list prompt'ları numaralar", () => {
    const r = spawnSync(process.execPath, [join(KOK, "copilot_log_player.mjs"), DEMO, "--list"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim().split("\n").length, 4);
  });
});

describe("Plugin yolu (JS ayrıştırıcı + şablon + ham log)", () => {
  test("ayrıştırıcı HTML'e gömülebilir", () => {
    const js = oku(AYRISTIRICI);
    assert.ok(!js.toLowerCase().includes("</script"));
    assert.ok(!js.includes("<!--"));
    assert.ok(!/[\u2028\u2029]/.test(js), "satır ayırıcı karakter kaçışla yazılmalı");
  });

  test("şablonda işaretler tek satır", () => {
    const satirlar = oku(SABLON).split(/\r?\n/);
    for (const isaret of ["//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__", "//__DILLER__"]) {
      assert.equal(satirlar.filter((s) => s === isaret).length, 1, isaret);
    }
  });

  test("skill başlığı geçerli YAML", () => {
    // Tırnaksız değerde ": " ya da " #" YAML'ı bozar; VS Code skill'i yükleyemez (spinner'da kalır).
    const metin = oku(join(KOK, "skills", "replay", "SKILL.md"));
    const bas = /^---\n([\s\S]*?)\n---\n/.exec(metin);
    assert.ok(bas, "SKILL.md --- ile başlayan bir başlık taşımalı");
    const alanlar = {};
    for (const satir of bas[1].split("\n")) {
      const i = satir.indexOf(": ");
      const anahtar = i < 0 ? satir : satir.slice(0, i), deger = i < 0 ? "" : satir.slice(i + 2);
      assert.ok(i >= 0 && /^[a-z-]+$/.test(anahtar), satir);
      if (deger[0] === "'" || deger[0] === '"') {
        assert.equal(deger.at(-1), deger[0], `${anahtar}: tırnak kapanmamış`);
        if (deger[0] === "'") assert.ok(!deger.slice(1, -1).replaceAll("''", "").includes("'"), `${anahtar}: tek tırnak '' diye yazılmalı`);
      } else {
        assert.ok(!/: | #|^[[\]{}&*!|>%@`,?-]/.test(deger), `${anahtar}: değeri tırnak içine alın`);
      }
      alanlar[anahtar] = deger;
    }
    assert.deepEqual(new Set(Object.keys(alanlar)), new Set(["name", "description"]));
  });

  const SH = ["/bin/sh", "/usr/bin/sh"].find(existsSync);
  test("replay.sh", { skip: !SH && "sh yok" }, () => {
    const [d, sil] = temizOrtam();
    try {
      mkdirSync(join(d, "session-state"));
      const r = spawnSync(SH, [join(KOK, "skills", "replay", "replay.sh"), DEMO, "2,4", "--acma"],
        { encoding: "utf8", env: { ...process.env, COPILOT_HOME: d } });
      assert.equal(r.status, 0, r.stderr);
      const cikti = r.stdout.trim();
      assert.equal(cikti, join(d, "oynatici", "demo-events.html"));
      const html = oku(cikti);
      for (const isaret of ["//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__", "//__DILLER__"]) assert.ok(!html.includes("\n" + isaret + "\n"));
      const blok = /<script type="application\/x-ndjson" id="olaylar">\n([\s\S]*?)<\/script>/.exec(html)[1];
      assert.ok(!blok.includes("<"), "logdaki < kaçışlı yazılmalı");
      const satirlar = (s) => s.split("\n").filter((x) => x.trim()).map((x) => JSON.parse(x));
      assert.deepEqual(satirlar(blok), satirlar(oku(DEMO)), "log değişmeden gömülmeli");
      const ayar = JSON.parse(/id="ayarlar">\n([\s\S]*?)\n<\/script>/.exec(html)[1]);
      assert.equal(ayar.promptlar, "2,4");
      const diller = /id="diller">\n([\s\S]*?)<\/script>/.exec(html)[1];
      assert.ok(!diller.includes("<"), "dil dosyalarındaki < kaçışlı yazılmalı");
      assert.deepEqual(JSON.parse(diller), DILLER, "dil dosyaları değişmeden gömülmeli");
    } finally {
      sil();
    }
  });
});

describe("Dil dosyaları (locales/*.json) ve biçimleyici", () => {
  const B = bicimleyici();
  const F = B.olustur(DILLER);
  const ADLAR = Object.keys(DILLER);
  const veri = veriUret();
  const yaprak = Object.fromEntries(ADLAR.map((d) => [d, yapraklar(DILLER[d])]));
  // Ayrıştırıcının yazdığı metinde kalmaması gereken Türkçe (logdan gelen düz metinler "X" yapılarak bakılır)
  const TURKCE = /[çğıöşüÇĞİÖŞÜ]|\b(bitti|hata|kez|sn|ve|bir|Bu|yok|tane|kadar|kredi|dakika|satır|karakter)\b/;
  const yalnizMesaj = (m) => JSON.parse(JSON.stringify(m), (k, v) => (typeof v === "string" && k !== "k" ? "X" : v));

  test("en az Türkçe ve İngilizce var", () => {
    assert.ok(ADLAR.includes("tr") && ADLAR.includes("en"));
    for (const d of ADLAR) for (const k of ["lang.name", "lang.short", "lang.intl", "lang.switchTo", "lang.current"]) assert.ok(yaprak[d].has(k), `${d}: ${k}`);
  });

  test("diller aynı anahtarları ve aynı parametreleri kullanır", () => {
    const tr = yaprak.tr;
    for (const d of ADLAR) {
      assert.deepEqual([...yaprak[d].keys()].sort(), [...tr.keys()].sort(), `${d}.json anahtarları tr.json ile aynı olmalı`);
      for (const [k, m] of yaprak[d]) {
        assert.deepEqual([...B.parametreler(m)].sort(), [...B.parametreler(tr.get(k))].sort(), `${d}: ${k} parametreleri`);
      }
    }
  });

  test("demo verisindeki her anahtar her dilde var", () => {
    const eksik = new Set();
    for (const m of mesajlar(veri)) for (const d of ADLAR) if (!yaprak[d].has(m.k)) eksik.add(`${d}: ${m.k}`);
    assert.deepEqual([...eksik], []);
  });

  test("şablonun kullandığı anahtarlar her dilde var", () => {
    const t = oku(SABLON);
    const anahtarlar = new Set([...t.matchAll(/\bt\(\s*"([\w.]+)"/g), ...t.matchAll(/\bk:\s*"([\w.]+)"/g), ...t.matchAll(/BICIM\.t\(\w+,\s*"([\w.]+)"/g)].map((m) => m[1]));
    for (const m of t.matchAll(/\bt\(\w+ \? "([\w.]+)" : "([\w.]+)"/g)) { anahtarlar.add(m[1]); anahtarlar.add(m[2]); }
    for (const m of t.matchAll(/\bt\(\w+(?:\.\w+)*(?:===?"\w+")? ?\? ?"([\w.]+)" ?: ?"([\w.]+)"/g)) { anahtarlar.add(m[1]); anahtarlar.add(m[2]); }
    const [order] = sablonSutunlari(t);
    for (const id of order) anahtarlar.add(`lane.${id}.name`);
    for (const id of order.filter((x) => x !== "llm")) anahtarlar.add(`lane.${id}.sub`);
    for (let n = 1; n <= 5; n++) anahtarlar.add(`level.${n}`);
    for (const x of ["auto", "light", "dark"]) anahtarlar.add(`theme.${x}`);
    for (const x of ["system", "user", "assistant", "tool", "skill", "gizli"]) anahtarlar.add(`role.${x}`);
    assert.ok(anahtarlar.size > 80, `şablondan yalnızca ${anahtarlar.size} anahtar okundu`);
    const eksik = [...anahtarlar].flatMap((k) => ADLAR.filter((d) => !yaprak[d].has(k)).map((d) => `${d}: ${k}`));
    assert.deepEqual(eksik, []);
  });

  test("her mesaj ayrıştırılabilir ve her dilde yazılabilir", () => {
    for (const d of ADLAR) for (const [k, m] of yaprak[d]) assert.doesNotThrow(() => B.ayristir(m), `${d}: ${k}`);
    for (const m of mesajlar(veri)) {
      for (const d of ADLAR) {
        const s = F.deger(d, m);
        assert.ok(!/[{}]/.test(F.deger(d, yalnizMesaj(m))), `${d}: ${m.k} → ${s.slice(0, 120)}`);
      }
    }
  });

  test("İngilizcede Türkçe kalmıyor", () => {
    const kalan = new Set();
    for (const m of mesajlar(veri)) {
      const s = F.deger("en", yalnizMesaj(m));
      if (TURKCE.test(s)) kalan.add(s.slice(0, 160));
    }
    for (const [k, m] of yaprak.en) if (k !== "lang.switchTo" && /[çğıöşüÇĞİÖŞÜ]/.test(m)) kalan.add(`${k}: ${m}`);
    assert.deepEqual([...kalan], []);
  });

  test("biçimleyici: çoğul, seçim, sayı stilleri", () => {
    const t = (d, k, p) => F.t(d, k, p);
    assert.equal(t("en", "final.summary", { llm: 1, sub: 0, tool: 2 }), "This request made 1 LLM call and 2 tool calls.");
    assert.equal(t("tr", "final.summary", { llm: 3, sub: 2, tool: 0 }), "Bu istek için 3 LLM çağrısı (subagent'larda 2 tane daha) yapıldı.");
    assert.equal(t("tr", "cost.prompt.totalValue", { credits: 0.0781, usd: 0.000781, sub: true }), "0,078 AI kredisi (≈ 0,00078 $) · subagent dahil");
    assert.equal(t("en", "cost.prompt.totalValue", { credits: 1234.5, usd: 12.3456, sub: false }), "1,234.500 AI credits (≈ $12.35)");
    assert.equal(t("tr", "subagent.done.seconds", { s: 6.25 }), "6,2 sn", "yarım çifte yuvarlanır");
    assert.equal(t("en", "cost.prompt.monthlyValue", { percent: 0.84, allowance: 3000 }), "0.840% (of a 3,000-credit monthly allowance)");
    assert.equal(t("tr", "cost.prompt.premiumValue", { n: "1.0" }), "1,0 (LLM çağrısı başına değil, prompt başına sayılır)", "logdaki yazımıyla gelen sayı");
    assert.equal(F.deger("en", { k: "content.moreLines", p: { text: "a", n: 1 } }), "a (+1 line)");
    assert.equal(F.deger("en", "x <geçici dosya> y"), "x <temp file> y");
    assert.equal(F.deger("tr", [{ k: "common.integer", p: { n: 1234 } }, "b"]), "1.234 · b");
    assert.equal(F.t("en", "yok.boyle.bir.anahtar"), "yok.boyle.bir.anahtar");
  });

  test("biçimleyici HTML'e gömülebilir", () => {
    const blok = /<script id="bicim">\n([\s\S]*?)<\/script>/.exec(oku(SABLON))[1];
    assert.ok(!blok.includes("<!--"));
  });

  // Gerçek oturum logları (varsa): ayrıştırıcı çökmemeli ve İngilizcede Türkçe kalmamalı. Loglar ve onlardan
  // üretilen HTML asla commit edilmez; bu test yalnızca bu makinedeki logları okur.
  const DURUM = join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "session-state");
  const gercekler = existsSync(DURUM) ? readdirSync(DURUM).map((d) => join(DURUM, d, "events.jsonl")).filter(existsSync) : [];
  test("gerçek loglar", { skip: !gercekler.length && "bu makinede Copilot oturum logu yok" }, () => {
    const kalan = new Set(), eksik = new Set();
    for (const f of gercekler) {
      const v = A.uret(A.oku(oku(f)), 300, { home: homedir() });
      for (const m of mesajlar(JSON.parse(JSON.stringify(v)))) {
        for (const d of ADLAR) if (!yaprak[d].has(m.k)) eksik.add(`${d}: ${m.k}`);
        const s = F.deger("en", yalnizMesaj(m));
        if (TURKCE.test(s)) kalan.add(s.slice(0, 160));
      }
    }
    assert.deepEqual([...eksik], []);
    assert.deepEqual([...kalan], []);
  });
});
