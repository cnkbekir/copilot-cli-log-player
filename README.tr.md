# Copilot CLI Log Player

[English](README.md) · **Türkçe**

GitHub Copilot CLI'ın kendi oturum logundan (`events.jsonl`) **adım adım gezilebilen bir eğitim sayfası** üretir. Bir isteğin içeride nasıl işlendiğini gerçek veriyle gösterir: kullanıcı → Copilot CLI (harness) → LLM → tool → tekrar LLM döngüsü (agent loop), her LLM çağrısında modele giden mesajların tamamı, token dökümü, skill'ler, MCP çağrıları ve hook'lar. Arayüz Türkçe ve İngilizce (düğme ya da `L` tuşu).

![Bir isteği adım adım gezmek: önce sequence diagram, sonra harita olarak agent loop](docs/demo-tr.gif)

![Bir LLM çağrısı: üstte akış, altta modele giden token dökümü ve mesajlar](docs/baglam.svg)

*Seviye 4 · skill yüklendikten sonraki LLM çağrısı. Üstte kim kime ne gönderdi; altta bu çağrıda LLM'e giden 21.092 token'ın dökümü ve mesajların kendisi. Sarı olanlar bu çağrıda yeni eklenenler.*

![Agent loop: LLM çağrısı, tool_call, tool, sonuç](docs/akis.svg)

*Seviye 2 · agent loop (panel gizli).*

![Hook'lar, yan LLM ve bir tool'un gerçek çıktısı](docs/hooks.svg)

*Seviye 5 · hook'lar ve yan model.*

<sub>Görseller tamamen uydurma bir demo oturumdan üretildi: [`examples/demo-events.jsonl`](examples/demo-events.jsonl).</sub>

## Neden?

Copilot'ın "nasıl çalıştığını" anlatan şemalar genelde temsilîdir. Oysa Copilot CLI her oturumda olan biteni zaten logluyor: hangi prompt'un LLM'e nasıl gittiği, modelin hangi tool'u istediği, tool'un ne döndürdüğü, kaç token harcandığı… Bu araç o logu, eğitimde ekrana yansıtılabilecek bir anlatıma çeviriyor.

## Özellikler

- **Üstte akış, altta gerçek metin.** Sütun başlıkları sabit; her adımda alt panelde logda ne yazıyorsa o görünür.
- **LLM'e giden mesajın kendisi.** Her LLM çağrısında modele giden mesaj listesi sırasıyla gösterilir; o çağrıda yeni eklenenler sarıyla işaretlenir.
- **Cache ve kredi.** Her çağrıda girdinin ne kadarının cache'ten okunduğu, çağrının AI kredisi maliyeti ve dolar karşılığı, istenirse aylık hakkınızın ne kadarı olduğu, prompt başına premium istek sayısı.
- **Token dökümü.** Girdinin ne kadarı system prompt, ne kadarı tool tanımları, ne kadarı konuşma geçmişi; system prompt'un bölümleri (copilot-instructions.md, AGENTS.md, skill listesi…).
- **5 seviye, basitten zora.** Seviye değiştirince aynı adımda kalırsınız; ayrıntı açılır veya kapanır.
- **Sunum modu.** Tam ekran, büyük yazı, açık/koyu tema, alt paneli gizleme.
- **Türkçe ve İngilizce.** Sayfa tarayıcının dilini izler; TR/EN düğmesi ya da `L` tuşuyla değişir. Log içeriği (prompt'lar, tool çıktıları) yazıldığı dilde kalır.
- **Bağımlılık yok.** Python 3.9+ standart kütüphanesi ya da Node; plugin olarak kurulduğunda ikisi de gerekmez. Çıktı tek bir HTML dosyası, internet gerektirmez.

## Plugin olarak: `/replay`

Copilot'a (VS Code'daki Copilot harness'ı ya da Copilot CLI) plugin olarak kurulduğunda, sohbete `/replay` yazmak o oturumun oynatıcısını üretip tarayıcıda açar. Python ya da Node gerekmez: skill'in betiği (`replay.ps1` Windows'ta, `replay.sh` macOS/Linux'ta) yalnızca dosyaları birleştirir, log tarayıcıda ayrıştırılır.

- **Copilot CLI:** repo aynı zamanda bir plugin marketplace'i (`.github/plugin/marketplace.json`). Önce bir kez marketplace olarak ekleyin, sonra plugin'i oradan kurun:

  ```bash
  copilot plugin marketplace add cnkbekir/copilot-cli-log-player
  ```

  ```bash
  copilot plugin install copilot-log-player@copilot-log-player
  ```

  Yeni sürümler için: `copilot plugin update copilot-log-player`. Doğrudan kurulum (`copilot plugin install cnkbekir/copilot-cli-log-player`) hâlâ çalışıyor ama Copilot CLI bunun kullanımdan kalkacağını, ileride yalnızca `plugin@marketplace` biçiminin destekleneceğini söyleyen bir uyarı veriyor.
- **VS Code:** Command Palette → **Chat: Install Plugin from Source** → `https://github.com/cnkbekir/copilot-cli-log-player` (ya da klonladığınız klasörün yolu). Ya da repoyu marketplace olarak ekleyin (**Chat: Manage Plugin Marketplaces** → `cnkbekir/copilot-cli-log-player`) ve **copilot-log-player**'ı Extensions görünümünden kurun. Ya da şu bağlantıyı tarayıcının adres çubuğuna yapıştırın (GitHub `vscode://` bağlantılarını tıklanabilir yapmaz):

  ```
  vscode://chat-plugin/install?source=cnkbekir%2Fcopilot-cli-log-player&plugin=copilot-log-player
  ```

| Yazdığınız | Ne olur |
|---|---|
| `/replay` | En son oturum (yani şu anki; son prompt `/replay` isteğinin kendisidir) |
| `/replay 2,5` ya da `/replay 3-6` | Yalnızca bu prompt'lar |
| `/replay be13ddda` | Kimliği böyle başlayan oturum |
| `/replay önceki oturumlar` | Son 10 oturumu listeler, hangisini istediğinizi sorar |

VS Code'da komut plugin adıyla birlikte `/copilot-log-player:replay` olarak listelenir; `/rep` yazınca önerilir. 0.1.1'e kadar komutun adı `/oynat`'tı. Sayfa `~/.copilot/oynatici/<oturum-id>.html` olarak kaydedilir. `/replay` bir LLM çağrısıyla çalışır (model betiği çalıştırır), bu yüzden az da olsa AI kredisi harcar ve VS Code terminal komutu için onay isteyebilir. Betikler doğrudan da çalıştırılabilir: `sh skills/replay/replay.sh --help`.

## Kurulum ve kullanım

```bash
git clone https://github.com/cnkbekir/copilot-cli-log-player
cd copilot-cli-log-player
```

1. Copilot CLI'da anlatmak istediğiniz örnekleri yazın (aynı oturumdaki her prompt sayfada ayrı bir sekme olur).
2. Oturumun logunu bulun; en yenisi genelde en son değişen klasördür:

   ```bash
   ls -t ~/.copilot/session-state | head -3
   ```

3. Oynatıcıyı üretin ve tarayıcıda açın:

   ```bash
   python3 copilot_log_player.py ~/.copilot/session-state/<oturum-id>/events.jsonl -o egitim.html
   ```

   İsteğe bağlı başlık: `--baslik "Ekibimizin eğitimi"`.

**Hemen denemek için** (Copilot CLI gerekmez):

```bash
python3 copilot_log_player.py examples/demo-events.jsonl -o demo.html
```

### Aylık kredi hakkı

Planınızın aylık AI kredisi hakkını verirseniz, maliyetler bu hakkın ne kadarı olduğuyla birlikte gösterilir. Belgeye göre Pro 1.500, Pro+ 7.000 kredi; Business ve Enterprise için hak kuruluşa göre değişir.

```bash
python3 copilot_log_player.py <events.jsonl> --aylik-kredi 1500 -o egitim.html
```

### Uzun oturumlar

Bir oturumda onlarca prompt olabilir. Hepsi sayfadaki **Örnek** listesinde yer alır; yalnızca eğitimde kullanacaklarınızı almak için:

```bash
python3 copilot_log_player.py <events.jsonl> --list                # numaralarıyla listele
python3 copilot_log_player.py <events.jsonl> --promptlar 2,5,9-11 -o egitim.html
```

### Belirli bir adıma link

Sayfa adresine eklenen parametrelerle doğrudan bir örnek, seviye ve adım açılır (hepsi isteğe bağlı):

```
egitim.html#ornek=3&seviye=4&adim=8&panel=0&aciklama=0&tema=light&sunum=1&gorunum=harita&dil=tr
```

## İki görünüm

- **Sequence diagram** (varsayılan): katılımcılar sütunlarda, zaman yukarıdan aşağı akar; bütün adımlar aynı anda görünür.
- **Harita:** katılımcılar 2D yerleşimde sabit durur (siz solda, harness ortada, LLM sağda, tool'lar altta, hook'lar ve yan model üstte). Her adımda yalnızca o adımın oku yanar; geçmiş oklar soluk kalır, sıradakiler görünmez. Aynı ok tekrar tekrar yandığı için agent loop'un döngü olduğu daha kolay görülür: soluk okların yanındaki `×2`, `×3` rozetleri o okun kaç kez kullanıldığını sayar. Seviye 3'ten itibaren LLM çağrısının etiketinde giden context'in büyüklüğü de yazar.

İkisi arasında `G` tuşuyla ya da üstteki düğmeyle geçilir; seçilen adım ve alt panel aynı kalır.

![Harita görünümü: üçüncü LLM çağrısı, geçmiş oklarda ×2 rozetleri](docs/harita.svg)

<sub>Görseli yeniden almak için: `#ornek=2&seviye=3&adim=10&gorunum=harita&panel=0&tema=light`, tarayıcıda hareket azaltma açıkken (Edge/Chrome: `--force-prefers-reduced-motion`), yoksa oku izleyen nokta yarı yolda yakalanır.</sub>

## Seviyeler

| Seviye | Görünen sütunlar | Ne eklenir |
|---|---|---|
| 1 · LLM ile konuşma | Geliştirici, Copilot CLI, LLM | İstek → LLM → yanıt. System prompt tek satır "gizli system prompt" olarak görünür. |
| 2 · Agent loop | + Tools | tool_call → tool → sonuç → tekrar LLM. Skill / VS Code / MCP tool'ları ve subagent'lar da "Tools" sütununda. |
| 3 · Context | (aynı) | Token çubuğu, cache kullanımı, AI kredisi maliyeti, system prompt'un bölümleri, CLI'ın prompt'a eklediği metinler, modelin düşünce özeti |
| 4 · Skill & MCP | + Skill, VS Code, MCP, Subagent | SKILL.md'nin yüklenmesi, `tool_search_tool`, MCP sunucusu, subagent'ın kendi görevi ve LLM çağrıları |
| 5 · Hooks & dahası | + Hooks, Yan LLM | Tüm hook'lar (girdi/çıktı), ana modelden ayrı çalışan küçük modeller |

İpucu: Seviye 1'i tool kullanmayan bir örnekle (ör. "merhaba") anlatın; tool'lu örnekler Seviye 2'den itibaren anlamlıdır.

## Tuşlar

| Tuş | İşlev |
|---|---|
| `←` `→` / `Space` | Önceki / sonraki adım |
| `Shift` + `←` `→` | Önceki / sonraki LLM çağrısı (context'i hızlı karşılaştırmak için) |
| `Home` `End` | İlk / son adım |
| `1` – `5` | Seviye |
| `P` | Sonraki örnek (prompt); tümü için üstteki **Örnek** listesi |
| `G` | Görünüm: sequence diagram ↔ harita |
| `F` | Sunum modu (tam ekran + büyük yazı) |
| `+` `−` | Sunum modunda yazı boyutu |
| `T` | Tema: otomatik → açık → koyu |
| `L` | Dil: Türkçe ↔ İngilizce |
| `H` | Alt paneli gizle / göster |
| `N` | Açıklama notlarını gizle / göster (sayılar ve tablolar kalır) |
| `A` | Alt paneldeki tüm mesaj kutularını ve ayrıntıları aç / kapat (adımlar arasında korunur) |

Bir satıra tıklamak o adıma gider; alt paneldeki uzun metin kutularına tıklamak tamamını açar.

## Sayılar nereden geliyor?

| Değer | Kaynak |
|---|---|
| Bir çağrının toplam girdi/çıktı token'ı, cache'ten okunan ve cache'e yazılan token | Ölçülmüş (`session.usage_record`) |
| Tool tanımlarının token'ı ve tool sayısı | Ölçülmüş (`toolTokenCount`, `availableToolCount`) |
| Bir çağrının maliyeti, token türüne göre birim fiyatlar | Ölçülmüş (`copilotUsage.totalNanoAiu`, `tokenDetails`, nanoAIU cinsinden) |
| AI kredisi ve dolar karşılığı | Hesaplanmış: nanoAIU ÷ 10⁹ = AI kredisi ([Copilot SDK belgesi](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing)), 1 AI kredisi = 0,01 $ ([fatura belgesi](https://docs.github.com/en/billing/concepts/product-billing/github-copilot-billing)). Kesin tutar için GitHub'daki kullanım sayfanızla karşılaştırın. |
| Konuşma geçmişinde görünmeyen kısım | Hesaplanmış: ölçülen konuşma toplamı − görünen mesajların tahmini (çoğunlukla şifreli düşünce blokları) |
| Prompt başına premium istek | Ölçülmüş (`session.usage_checkpoint` farkı) |
| System prompt'un token karşılığı | Hesaplanmış: ilk LLM çağrısının tool dışı girdisi |
| System prompt bölümleri, tek tek mesajların token'ı | **Tahmin:** karakter sayısı × logdan çıkarılan karakter/token oranı |

LLM'e giden mesaj listesi logda tek bir olay olarak yoktur; her çağrıdan önceki kullanıcı mesajları, yanıtlar, tool sonuçları ve skill içerikleri sırayla toplanarak yeniden kurulur.

## ⚠️ Paylaşmadan önce

Üretilen HTML, logdaki **gerçek içeriği** taşır: tool çıktıları (ör. `ls -la` → kullanıcı adı, dosya adları), skill ve MCP yanıtları, modelin düşünce özeti. Ev dizini yolu `~` ile değiştirilir; geri kalanı olduğu gibi kalır. Sistem prompt'unun (copilot-instructions.md, AGENTS.md) yalnızca bölüm adları ve boyutları gösterilir, metni gösterilmez. Şirket ortamında üretilen dosyaları paylaşmadan önce içeriğini kontrol edin.

**`/replay` ile üretilen sayfa daha fazlasını taşır:** log ayrıştırılmadan, olduğu gibi gömülür. Sayfada gösterilmeyenler de (system prompt'un tam metni, şifreli düşünce blokları, ev dizini yolları) dosyanın içindedir. Böyle bir sayfayı paylaşmak, oturum logunu paylaşmak demektir. Paylaşılacak bir sayfa için Python ya da Node üreticisini kullanın.

## İsteğe bağlı: Archify görünümleri

`archify/` klasöründeki script'ler aynı logdan [Archify](https://github.com/tt-a1i/archify) diyagramları için JSON üretir. Archify ayrıca kurulmalıdır.

| Script | Çıktı |
|---|---|
| `archify/copilot_log_to_archify.py <log> --prompt 3 --out <klasör>` | Sequence diyagramı + Story brief'i |
| `archify/copilot_log_views.py <log> waterfall --prompt 3 --out <klasör>` | Zaman çizelgesi: LLM mi, tool mu? |
| `archify/copilot_log_views.py <log> tree --prompt 3 --call 2 --out <klasör>` | Tek bir LLM çağrısının token dökümü |

Ardından Archify ile render edin, örneğin:

```bash
node <archify>/bin/archify.mjs finalize sequence <klasör>/candidate.json <klasör>/diyagram.html --quality showcase --json
```

## Sınırlar

- `events.jsonl` biçimi GitHub tarafından belgelenmemiştir ve sürümle değişebilir. Copilot CLI `1.0.114` ve VS Code'un yazdığı bir `1.0.122` loguyla test edildi; daha eski sürümlerde hook, skill ve MCP olayları bulunmayabilir.
- Subagent'lar (arka planda çalışma, hata, bildirim ve `read_agent` dahil) gerçek bir logla test edildi. Paralel tool çağrıları ve reddedilen tool çağrıları henüz yalnızca uydurma bir logla denendi.
- `/replay` betikleri macOS'ta ve Windows'ta (`replay.ps1`, Windows PowerShell 5.1) denendi. BT'nin Group Policy ile PowerShell çalıştırma politikası dayattığı makinelerde betik çalışmayabilir.

## Dosyalar

```
copilot_log_player.py         Oynatıcıyı üretir (ana giriş noktası)
copilot_log_player.mjs        Aynısı, Node ile (python yerine node copilot_log_player.mjs …)
copilot_log_ayristirici.js    Ayrıştırıcının JavaScript sürümü (Node'da ve tarayıcıda çalışır)
copilot_player_template.html  Oynatıcının HTML/CSS/JS şablonu (İngilizce çeviri dahil)
copilot_log_core.py           Ortak log okuma ve özetleme fonksiyonları
plugin.json, skills/replay/   Copilot plugin'i: /replay skill'i ve betikleri
.github/plugin/               marketplace.json: bu repo bir plugin marketplace'i olarak
archify/                      İsteğe bağlı Archify dönüştürücüleri
examples/make_demo_log.py     Uydurma demo logu üretir
examples/demo-events.jsonl    Demo log (README görselleri bundan)
tests/test_duman.py           Duman testi: python3 -m unittest discover -s tests
docs/                         README görselleri
```

## Lisans

[MIT](LICENSE)
