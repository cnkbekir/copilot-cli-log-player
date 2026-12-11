"""Duman testi: demo log uçtan uca işleniyor mu, üretilen veri oynatıcının beklediği biçimde mi?

Çalıştırma (repo kökünden):  python3 -m unittest discover -s tests -v

Yalnızca standart kütüphane. Demo logu (examples/demo-events.jsonl) okur ama yeniden üretmez.
Tarayıcıda çizilen şeyleri (harita okları, başlık taşması) denetlemez; onlar için
AGENTS.md'deki tarayıcı adımlarına bakın.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, KOK)

import copilot_log_core as core  # noqa: E402
import copilot_log_player as oynatici  # noqa: E402

DEMO = os.path.join(KOK, "examples", "demo-events.jsonl")
SABLON = os.path.join(KOK, "copilot_player_template.html")
TURLER = {"llm", "donus", "arac", "hook", "ana", "normal"}


def oku(yol):
    with open(yol, encoding="utf-8") as f:
        return f.read()


def sablon_sutunlari(t=None):
    """Şablondaki ORDER listesi ve LANES / HARITA tablolarının anahtarları."""
    t = t if t is not None else oku(SABLON)
    order = re.findall(r'"(\w+)"', re.search(r"const ORDER = \[(.*?)\];", t).group(1))

    def anahtarlar(ad):
        govde = re.search(rf"const {ad} = \{{(.*?)\n\}};", t, re.S).group(1)
        # Anahtar satır başında ya da virgülden sonra gelir; LANES içindeki ad:[…] gibi alanlar sayılmaz
        return set(re.findall(r"(?:^|,)\s*(\w+):\s*[\[{]", re.sub(r"\{[^{}]*\}", "{}", govde), re.M))

    return order, anahtarlar("LANES"), anahtarlar("HARITA")


class DemoVerisi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.veri = oynatici.uret(core.oku(DEMO))
        cls.adimlar = [s for p in cls.veri["promptlar"] for s in p["adimlar"]]

    def test_promptlar_ve_uyari(self):
        self.assertEqual(len(self.veri["promptlar"]), 4)
        self.assertEqual(self.veri.get("uyarilar"), [], "demo logda tanınmayan olay olmamalı")

    def test_adim_alanlari(self):
        order, _, _ = sablon_sutunlari()
        for s in self.adimlar:
            with self.subTest(adim=s["etiket"]):
                self.assertIn(s["from"], order)
                self.assertIn(s["to"], order)
                self.assertIn(s["seviye"], range(1, 6))
                self.assertIn(s["tur"], TURLER)
                self.assertTrue(s["etiket"].strip())
                self.assertNotIn("_k", s, "sıralama anahtarı veriye sızmamalı")

    def test_her_prompt_yanitla_biter(self):
        for p in self.veri["promptlar"]:
            son = p["adimlar"][-1]
            self.assertEqual((son["from"], son["to"], son["etiket"]), ("cli", "user", "yanıt"), p["metin"])

    def test_llm_adimlarinda_model(self):
        for s in self.adimlar:
            if s["to"] in ("llm", "side") or s["from"] == "llm":
                with self.subTest(adim=s["etiket"]):
                    self.assertTrue(s.get("model"), "LLM'e giden ve LLM'den dönen her adım modeli taşımalı")

    def test_context_toplami_olculenle_tutarli(self):
        # Mesajların (görünmeyen kısım dahil) token toplamı ölçülen konuşma token'ına eşit olmalı
        for s in self.adimlar:
            for b in s["detay"]:
                if b.get("tur") != "baglam":
                    continue
                with self.subTest(adim=s["etiket"]):
                    self.assertEqual(b["sistem"] + b["araclar"] + b["gecmis"], b["toplam"])
                    self.assertAlmostEqual(sum(o["token"] for o in b["ogeler"]), b["gecmis"], delta=len(b["ogeler"]))

    def test_context_window_siniri(self):
        # Her çağrı logdaki maxPromptTokens'ı taşır; ana model ve subagent'ın sınırı ayrı
        baglamlar = [b for s in self.adimlar for b in s["detay"] if b.get("tur") == "baglam"]
        self.assertTrue(baglamlar)
        for b in baglamlar:
            self.assertTrue(b["sinir"] and b["toplam"] <= b["sinir"])
        self.assertGreater(len({b["sinir"] for b in baglamlar}), 1, "subagent'ın sınırı ana modelinkinden ayrı görünmeli")

    def test_tool_listesi(self):
        # session.tool_baseline yalnızca ana agent'ın çağrılarına bağlanır; demoda ui-docs tool'ları ertelenir
        baglamlar = [(s, b) for s in self.adimlar for b in s["detay"] if b.get("tur") == "baglam"]
        ana = [b for s, b in baglamlar if not s["etiket"].startswith("subagent")]
        self.assertTrue(ana and all(b.get("tool_listesi") for b in ana))
        self.assertFalse(any(b.get("tool_listesi") for s, b in baglamlar if s["etiket"].startswith("subagent")))
        tl = ana[0]["tool_listesi"]
        self.assertIn("tool_search_tool", tl["yuklu"])
        self.assertIn("ui-docs-search-components", tl["ertelenen"])
        self.assertEqual(len(tl["yuklu"]), ana[0]["arac_sayisi"], "context'teki tool sayısı availableToolCount ile aynı olmalı")

    def test_skill_listesi_kaynaga_gore(self):
        # <location> varsa skill listesi kaynağa göre bölünür; satırların toplamı bloğun uzunluğudur
        sk = lambda ad, konum="": f"<skill>\n<name>{ad}</name>\n<description>d</description>\n{konum}</skill>"
        blok = "<available_skills>\n" + "\n".join([sk("a", "<location>project</location>\n"), sk("b", "<location>plugin</location>\n"),
                                                    sk("c", "<location>project</location>\n")]) + "\n</available_skills>"
        g = core.skill_gruplari(blok)
        self.assertEqual([ad for ad, _ in g], ["Skill listesi: proje (2 skill)", "Skill listesi: plugin (1 skill)"])
        self.assertEqual(sum(c for _, c in g), len(blok))
        eski = "<available_skills>\n" + sk("a") + "\n</available_skills>"
        self.assertEqual(core.skill_gruplari(eski), [("Skill listesi (1 skill: ad + açıklama)", len(eski))])
        ilk = next(b for s in self.adimlar for b in s["detay"] if b.get("tur") == "baglam")
        adlar = [x["ad"] for x in ilk["sistem_bolumleri"]]
        self.assertIn("Skill listesi: proje (4 skill)", adlar)
        self.assertIn("Skill listesi: plugin (1 skill)", adlar)

    def test_maliyet_satirlari_toplamla_tutarli(self):
        # Token türü satırlarının tutarı logdaki totalNanoAiu'ya eşit olmalı (tamsayıya yuvarlama payı ile)
        baglamlar = [b for s in self.adimlar for b in s["detay"] if b.get("tur") == "baglam" and b.get("kredi")]
        self.assertTrue(baglamlar)
        for b in baglamlar:
            k = b["kredi"]
            self.assertAlmostEqual(sum(r["tutar"] for r in k["satirlar"]), k["toplam"], delta=len(k["satirlar"]))
        # Demo, cache'e yazma ücreti 0 olan bir model de içerir (subagent): şablon bunu ayrı anlatır
        ucretsiz = [b for b in baglamlar
                    if any(r["tur"] == oynatici.KREDI_TUR["cache_write"] and r["birim"] == 0 for r in b["kredi"]["satirlar"])]
        self.assertTrue(ucretsiz, "yazma ücreti 0 olan çağrı yok")
        self.assertTrue(any(b["onbellek"] > 0 for b in ucretsiz), "ücretsiz yazmalı modelin sonraki çağrısı cache'ten okumalı")


class Sablon(unittest.TestCase):
    def test_her_sutunun_ad_ve_harita_konumu_var(self):
        order, lanes, harita = sablon_sutunlari()
        self.assertEqual(set(order), lanes, "ORDER ile LANES aynı sütunları içermeli")
        self.assertEqual(set(order), harita, "yeni sütun eklenince HARITA'ya da konum verin")

    def test_uctan_uca_html(self):
        with tempfile.TemporaryDirectory() as d:
            cikti = os.path.join(d, "demo.html")
            r = subprocess.run([sys.executable, os.path.join(KOK, "copilot_log_player.py"), DEMO, "-o", cikti],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            html = oku(cikti)
        self.assertNotIn("/*__DATA__*/null", html, "veri şablona gömülmeli")
        m = re.search(r"const DATA = (\{.*?\}) \|\| olaylardanVeri\(\);\n", html, re.S)
        self.assertIsNotNone(m)
        self.assertEqual(len(json.loads(m.group(1).replace("<\\/", "</"))["promptlar"]), 4)


AYRISTIRICI = os.path.join(KOK, "copilot_log_ayristirici.js")
NODE = shutil.which("node")
SH = shutil.which("sh")


class PluginYolu(unittest.TestCase):
    """Plugin'in yolu: JS ayrıştırıcı + şablon + ham log, Python ya da Node olmadan (skills/replay)."""

    def test_ayristirici_htmle_gomulebilir(self):
        js = oku(AYRISTIRICI)
        self.assertNotIn("</script", js.lower())
        self.assertNotIn("<!--", js)
        self.assertNotRegex(js, "[\u2028\u2029]", "satır ayırıcı karakter kaçışla yazılmalı")

    def test_sablonda_isaretler_tek_satir(self):
        satirlar = oku(SABLON).splitlines()
        for isaret in ("//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__"):
            self.assertEqual(satirlar.count(isaret), 1, isaret)

    def test_skill_basligi_gecerli_yaml(self):
        # Tırnaksız değerde ": " ya da " #" YAML'ı bozar; VS Code skill'i yükleyemez (spinner'da kalır).
        metin = oku(os.path.join(KOK, "skills", "replay", "SKILL.md"))
        bas = re.match(r"---\n(.*?)\n---\n", metin, re.S)
        self.assertIsNotNone(bas, "SKILL.md --- ile başlayan bir başlık taşımalı")
        alanlar = {}
        for satir in bas.group(1).splitlines():
            anahtar, ayrac, deger = satir.partition(": ")
            self.assertTrue(ayrac and re.fullmatch(r"[a-z-]+", anahtar), satir)
            if deger[:1] in "'\"":
                self.assertEqual(deger[-1], deger[0], f"{anahtar}: tırnak kapanmamış")
                ic = deger[1:-1]
                if deger[0] == "'":
                    self.assertNotIn("'", ic.replace("''", ""), f"{anahtar}: tek tırnak '' diye yazılmalı")
            else:
                self.assertNotRegex(deger, r": | #|^[\[\]{}&*!|>%@`,?-]", f"{anahtar}: değeri tırnak içine alın")
            alanlar[anahtar] = deger
        self.assertEqual(set(alanlar), {"name", "description"})

    @unittest.skipUnless(NODE, "node yok")
    def test_js_python_ile_ayni(self):
        r = subprocess.run([NODE, os.path.join(KOK, "copilot_log_player.mjs"), DEMO, "--json"],
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), json.loads(json.dumps(oynatici.uret(core.oku(DEMO)))))

    @unittest.skipUnless(SH, "sh yok")
    def test_replay_sh(self):
        with tempfile.TemporaryDirectory() as d:
            ortam = dict(os.environ, COPILOT_HOME=d)
            os.makedirs(os.path.join(d, "session-state"))
            r = subprocess.run([SH, os.path.join(KOK, "skills", "replay", "replay.sh"), DEMO, "2,4", "--acma"],
                               capture_output=True, text=True, env=ortam)
            self.assertEqual(r.returncode, 0, r.stderr)
            cikti = r.stdout.strip()
            self.assertEqual(cikti, os.path.join(d, "oynatici", "demo-events.html"))
            html = oku(cikti)
        for isaret in ("//__AYRISTIRICI__", "//__OLAYLAR__", "//__AYARLAR__"):
            self.assertNotIn("\n" + isaret + "\n", html)
        blok = re.search(r'<script type="application/x-ndjson" id="olaylar">\n(.*?)</script>', html, re.S).group(1)
        self.assertNotIn("<", blok, "logdaki < kaçışlı yazılmalı")
        satir = [json.loads(s) for s in blok.splitlines() if s.strip()]
        self.assertEqual(satir, core.oku(DEMO), "log değişmeden gömülmeli")
        ayar = json.loads(re.search(r'id="ayarlar">\n(.*?)\n</script>', html, re.S).group(1))
        self.assertEqual(ayar["promptlar"], "2,4")


# Ayrıştırıcının yazdığı metinler (etiket, başlık, açıklama, tablo satırları…) İngilizceye çevrilince
# içinde Türkçe kalmamalı. Kullanıcının “tırnak içindeki” sözleri ve logdan gelen içerik çevrilmez.
CEVIRI_DENETIMI = r"""
const kod = require("fs").readFileSync(process.argv[1], "utf8");
eval(/<script id="ceviri">\n([\s\S]*?)<\/script>/.exec(kod)[1]);
const { cevir } = globalThis.CopilotCeviri;
const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
const tr = /[çğıöşüÇĞİÖŞÜ]|\b(bitti|hata|kez|sn|ve|bir|Bu|yok|tane|kadar|kredi|dakika)\b/;
const kalan = new Set();
const bak = (s) => { if (typeof s !== "string") return; const x = cevir(s).replace(/“[^”]*”/g, "“…”"); if (tr.test(x)) kalan.add(x.slice(0, 160)); };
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
console.log(JSON.stringify([...kalan]));
"""


class Ceviri(unittest.TestCase):
    """Şablondaki <script id="ceviri"> bloğu: arayüzün İngilizcesi."""

    def test_blok_htmle_gomulebilir(self):
        blok = re.search(r'<script id="ceviri">\n(.*?)</script>', oku(SABLON), re.S).group(1)
        self.assertNotIn("<!--", blok)

    @unittest.skipUnless(NODE, "node yok")
    def test_demodaki_her_metin_cevriliyor(self):
        veri = json.dumps(oynatici.uret(core.oku(DEMO)), ensure_ascii=False)
        r = subprocess.run([NODE, "-e", CEVIRI_DENETIMI, SABLON], input=veri,
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), [], "çeviri kuralı eksik")


if __name__ == "__main__":
    unittest.main()
