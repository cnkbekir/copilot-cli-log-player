#!/usr/bin/env node
// Copilot oturum logundan (events.jsonl) oynatıcı HTML'i üretir.
//
// Kullanım:
//   node copilot_log_player.mjs <events.jsonl> -o oynatici.html [--baslik "Eğitim"] [--promptlar 2,5] [--aylik-kredi 3000]
//   node copilot_log_player.mjs <events.jsonl> --list
//   node copilot_log_player.mjs <events.jsonl> --json [--guzel]   (yalnızca veriyi yazdırır; testler için)
//
// Bağımlılık yok. Üretilen HTML'de veri ve dil dosyaları (locales/*.json) gömülüdür (ham log değil), internet gerektirmez.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KOK = dirname(fileURLToPath(import.meta.url));
const A = createRequire(import.meta.url)("./copilot_log_ayristirici.js");

function argumanlar(argv) {
  const a = { out: "copilot-oynatici.html" };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "-o" || x === "--out") a.out = argv[++i];
    else if (x === "--baslik") a.baslik = argv[++i];
    else if (x === "--promptlar") a.promptlar = argv[++i];
    else if (x === "--aylik-kredi") a.aylikKredi = parseFloat(argv[++i]);
    else if (x === "--list") a.list = true;
    else if (x === "--json") a.json = true;
    else if (x === "--guzel") a.guzel = true;
    else if (x === "-h" || x === "--help") a.yardim = true;
    else if (!a.events) a.events = x;
    else throw new Error(`Bilinmeyen argüman: ${x}`);
  }
  return a;
}

const a = argumanlar(process.argv.slice(2));
if (a.yardim || !a.events) {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 8).map((s) => s.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(a.events ? 0 : 2);
}
const events = A.oku(readFileSync(a.events, "utf8"));
if (a.list) {
  console.log(A.listele(events).join("\n"));
  process.exit(0);
}
const data = A.uret(events, a.aylikKredi ?? null, { home: homedir() });
if (a.json) {
  writeFileSync(1, a.guzel ? JSON.stringify(data, null, 1) + "\n" : JSON.stringify(data));
  process.exit(0);
}
for (const [pn, t, n] of data.uyarilar) {
  console.error(`uyarı: prompt ${pn}: oynatıcının tanımadığı olay '${t}' (${n} kez) gösterilmedi; Seviye 5'te son adımda listelenir.`);
}
delete data.uyarilar;
if (a.promptlar) {
  data.promptlar = A.promptSec(data.promptlar, a.promptlar);
  if (!data.promptlar.length) {
    console.error("Seçilen numaralarda prompt yok; --list ile numaralara bakın.");
    process.exit(1);
  }
}
// --baslik verilmezse başlık dil dosyasından gelir (title.default)
data.baslik = a.baslik ?? { k: "title.default" };
// Gömülen JSON'da "<" \u003c yazılır: değer değişmez ama logdaki "</script>" ya da "<!--" sayfayı bozamaz
const gom = (x) => JSON.stringify(x).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const diller = {};
for (const f of readdirSync(join(KOK, "locales")).filter((f) => f.endsWith(".json")).sort()) {
  diller[f.slice(0, -5)] = JSON.parse(readFileSync(join(KOK, "locales", f), "utf8"));
}
const tpl = readFileSync(join(KOK, "copilot_player_template.html"), "utf8");
const html = tpl.replace("/*__DATA__*/null", () => gom(data)).replace(/^\/\/__DILLER__$/m, () => gom(diller));
writeFileSync(a.out, html, "utf8");
const n = data.promptlar.reduce((t, p) => t + p.adimlar.length, 0);
console.log(`${a.out} · ${data.promptlar.length} prompt, ${n} adım`);
