"""Duman testi: demo log uçtan uca işleniyor mu, üretilen veri oynatıcının beklediği biçimde mi?

Çalıştırma (repo kökünden):  python3 -m unittest discover -s tests -v

Yalnızca standart kütüphane. Demo logu (examples/demo-events.jsonl) okur ama yeniden üretmez.
Tarayıcıda çizilen şeyleri (harita okları, başlık taşması) denetlemez; onlar için
AGENTS.md'deki tarayıcı adımlarına bakın.
"""

import json
import os
import re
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
        return set(re.findall(r"(\w+):\s*[\[{]", govde))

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
        m = re.search(r"const DATA = (\{.*?\});\n", html, re.S)
        self.assertIsNotNone(m)
        self.assertEqual(len(json.loads(m.group(1).replace("<\\/", "</"))["promptlar"]), 4)


if __name__ == "__main__":
    unittest.main()
