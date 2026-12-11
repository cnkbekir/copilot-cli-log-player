// Duman testi: demo log uçtan uca işleniyor mu, üretilen veri oynatıcının beklediği biçimde mi?
//
// Çalıştırma (repo kökünden):  node --test tests/
//
// Bağımlılık yok. Demo logu (examples/demo-events.jsonl) okur ama yeniden üretmez.
// Tarayıcıda çizilen şeyleri (harita okları, başlık taşması) denetlemez; onlar için
// AGENTS.md'deki tarayıcı adımlarına bakın.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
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
const TURLER = new Set(["llm", "donus", "arac", "hook", "ana", "normal"]);

const oku = (yol) => readFileSync(yol, "utf8");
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
      assert.ok(s.etiket.trim());
      assert.ok(!("_k" in s), "sıralama anahtarı veriye sızmamalı");
    }
  });

  test("her prompt yanıtla biter", () => {
    for (const p of veri.promptlar) {
      const son = p.adimlar.at(-1);
      assert.deepEqual([son.from, son.to, son.etiket], ["cli", "user", "yanıt"], p.metin);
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
    const ana = baglamlar.filter(([s]) => !s.etiket.startsWith("subagent")).map(([, b]) => b);
    assert.ok(ana.length && ana.every((b) => b.tool_listesi));
    assert.ok(!baglamlar.some(([s, b]) => s.etiket.startsWith("subagent") && b.tool_listesi));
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
    assert.deepEqual(g.map(([ad]) => ad), ["Skill listesi: proje (2 skill)", "Skill listesi: plugin (1 skill)"]);
    assert.equal(g.reduce((t, [, c]) => t + c, 0), blok.length);
    const eski = "<available_skills>\n" + sk("a") + "\n</available_skills>";
    assert.deepEqual(A.skillGruplari(eski), [["Skill listesi (1 skill: ad + açıklama)", eski.length]]);
    const adlar = baglamlar[0][1].sistem_bolumleri.map((x) => x.ad);
    assert.ok(adlar.includes("Skill listesi: proje (4 skill)"));
    assert.ok(adlar.includes("Skill listesi: plugin (1 skill)"));
  });

  test("maliyet satırları toplamla tutarlı", () => {
    // Token türü satırlarının tutarı logdaki totalNanoAiu'ya eşit olmalı (tamsayıya yuvarlama payı ile)
    const krediler = baglamlar.map(([, b]) => b).filter((b) => b.kredi);
    assert.ok(krediler.length);
    for (const b of krediler) yakin(b.kredi.satirlar.reduce((t, r) => t + r.tutar, 0), b.kredi.toplam, b.kredi.satirlar.length);
    // Demo, cache'e yazma ücreti 0 olan bir model de içerir (subagent): şablon bunu ayrı anlatır
    const ucretsiz = krediler.filter((b) => b.kredi.satirlar.some((r) => r.tur === A.KREDI_TUR.cache_write && r.birim === 0));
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
      assert.equal(JSON.parse(m[1].replaceAll("<\\/", "</")).promptlar.length, 4);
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
    for (const isaret of ["//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__"]) {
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
      for (const isaret of ["//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__"]) assert.ok(!html.includes("\n" + isaret + "\n"));
      const blok = /<script type="application\/x-ndjson" id="olaylar">\n([\s\S]*?)<\/script>/.exec(html)[1];
      assert.ok(!blok.includes("<"), "logdaki < kaçışlı yazılmalı");
      const satirlar = (s) => s.split("\n").filter((x) => x.trim()).map((x) => JSON.parse(x));
      assert.deepEqual(satirlar(blok), satirlar(oku(DEMO)), "log değişmeden gömülmeli");
      const ayar = JSON.parse(/id="ayarlar">\n([\s\S]*?)\n<\/script>/.exec(html)[1]);
      assert.equal(ayar.promptlar, "2,4");
    } finally {
      sil();
    }
  });
});

describe("Çeviri (şablondaki <script id=\"ceviri\"> bloğu: arayüzün İngilizcesi)", () => {
  const blok = /<script id="ceviri">\n([\s\S]*?)<\/script>/.exec(oku(SABLON))[1];

  test("blok HTML'e gömülebilir", () => {
    assert.ok(!blok.includes("<!--"));
  });

  test("demodaki her metin çevriliyor", () => {
    // Ayrıştırıcının yazdığı metinler (etiket, başlık, açıklama, tablo satırları…) İngilizceye çevrilince
    // içinde Türkçe kalmamalı. Kullanıcının “tırnak içindeki” sözleri ve logdan gelen içerik çevrilmez.
    const ortam = vm.createContext({});
    vm.runInContext(blok, ortam);
    const { cevir } = ortam.CopilotCeviri;
    const tr = /[çğıöşüÇĞİÖŞÜ]|\b(bitti|hata|kez|sn|ve|bir|Bu|yok|tane|kadar|kredi|dakika)\b/;
    const kalan = new Set();
    const bak = (s) => {
      if (typeof s !== "string") return;
      const x = cevir(s).replace(/“[^”]*”/g, "“…”");
      if (tr.test(x)) kalan.add(x.slice(0, 160));
    };
    const d = veriUret();
    bak(d.baslik);
    for (const p of d.promptlar) for (const a of p.adimlar) {
      for (const k of ["etiket", "baslik", "aciklama", "model"]) bak(a[k]);
      for (const b of a.detay) {
        bak(b.etiket);
        if (b.tur === "ozet") for (const [k, v] of b.satirlar) { bak(k); bak(v); }
        if (b.tur === "baglam") {
          for (const o of b.ogeler) { bak(o.baslik); if (o.rol === "gizli") bak(o.metin); }
          for (const x of b.sistem_bolumleri) bak(x.ad);
          if (b.kredi) for (const r of b.kredi.satirlar) bak(r.tur);
        }
      }
    }
    assert.deepEqual([...kalan], [], "çeviri kuralı eksik");
  });
});
