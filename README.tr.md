# Copilot CLI Log Player

[English](README.md) · **Türkçe**

GitHub Copilot CLI'ın kendi oturum logundan (`events.jsonl`) **adım adım gezilebilen bir eğitim sayfası** üretir. Bir isteğin içeride nasıl işlendiğini gerçek veriyle gösterir: kullanıcı → Copilot CLI (harness) → LLM → tool → tekrar LLM döngüsü (agent loop), her LLM çağrısında modele giden mesajların tamamı, token dökümü, skill'ler, MCP çağrıları ve hook'lar. Arayüz Türkçe ve İngilizce (düğme ya da `L` tuşu).

![Bir isteği adım adım gezmek: önce sequence diagram, sonra harita olarak agent loop](docs/demo-tr.gif)

![Bir LLM çağrısı: üstte akış, altta modele giden token dökümü ve mesajlar](docs/baglam.svg)

*Seviye 4 · skill yüklendikten sonraki LLM çağrısı. Üstte kim kime ne gönderdi; altta bu çağrıda LLM'e giden 22.394 token'ın dökümü ve mesajların kendisi. Sarı olanlar bu çağrıda yeni eklenenler.*

![Agent loop: LLM çağrısı, tool_call, tool, sonuç](docs/akis.svg)

*Seviye 2 · agent loop (panel gizli).*

![Hook'lar, yan LLM ve bir tool'un gerçek çıktısı](docs/hooks.svg)

*Seviye 5 · hook'lar ve yan model.*

<sub>Görseller tamamen uydurma bir demo oturumdan üretildi: [`examples/demo-events.jsonl`](examples/demo-events.jsonl). Demo oturumun prompt'ları İngilizcedir.</sub>

## Neden?

Copilot'ın "nasıl çalıştığını" anlatan şemalar genelde temsilîdir. Oysa Copilot CLI her oturumda olan biteni zaten logluyor: hangi prompt'un LLM'e nasıl gittiği, modelin hangi tool'u istediği, tool'un ne döndürdüğü, kaç token harcandığı… Bu araç o logu, eğitimde ekrana yansıtılabilecek bir anlatıma çeviriyor.

## Özellikler

- **Üstte akış, altta gerçek metin.** Sütun başlıkları sabit; her adımda alt panelde logda ne yazıyorsa o görünür.
- **LLM'e giden mesajın kendisi.** Her LLM çağrısında modele giden mesaj listesi sırasıyla gösterilir; o çağrıda yeni eklenenler sarıyla işaretlenir.
- **Cache ve kredi.** Her çağrıda girdinin ne kadarının cache'ten okunduğu, çağrının AI kredisi maliyeti ve dolar karşılığı, istenirse aylık hakkınızın ne kadarı olduğu, prompt başına premium istek sayısı. Prompt listesinde her prompt'un AI kredisi ve oturumun toplamı yazar; geri dönen adımda ne kadar sürdüğü görünür (LLM'in yanıtı, tool'un çalışması).
- **Token dökümü.** Girdinin ne kadarı system prompt, ne kadarı tool tanımları, ne kadarı konuşma geçmişi; system prompt'un bölümleri (copilot-instructions.md, AGENTS.md, skill listesi…).
- **5 seviye, basitten zora.** Seviye değiştirince aynı adımda kalırsınız; ayrıntı açılır veya kapanır.
- **Sunum modu.** Tam ekran, büyük yazı, açık/koyu tema, alt paneli gizleme.
- **Türkçe ve İngilizce.** Sayfa tarayıcının dilini izler; TR/EN düğmesi ya da `L` tuşuyla değişir. Log içeriği (prompt'lar, tool çıktıları) yazıldığı dilde kalır. Bütün metinler dil başına bir JSON dosyasında (`locales/`); yeni bir dil için tek bir dosya eklemek yeter (bkz. `AGENTS.md`).
- **Bağımlılık yok.** Komut satırı için Node 18+; plugin olarak kurulduğunda o da gerekmez. Çıktı tek bir HTML dosyası, internet gerektirmez.

## Plugin olarak: `/replay`

Copilot'a (VS Code'daki Copilot harness'ı ya da Copilot CLI) plugin olarak kurulduğunda, sohbete `/replay` yazmak o oturumun oynatıcısını üretip tarayıcıda açar. Node gerekmez: skill'in betiği (`replay.ps1` Windows'ta, `replay.sh` macOS/Linux'ta) yalnızca dosyaları birleştirir, log tarayıcıda ayrıştırılır.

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

VS Code'da komut plugin adıyla birlikte `/copilot-log-player:replay` olarak listelenir; `/rep` yazınca önerilir. 0.1.1'e kadar komutun adı `/oynat`'tı. Sayfa `~/.copilot/replay/<oturum-id>.html` olarak kaydedilir (0.3.0'a kadar `~/.copilot/oynatici/` idi; daha önce üretilen sayfalar orada kalır). `/replay` bir LLM çağrısıyla çalışır (model betiği çalıştırır), bu yüzden az da olsa AI kredisi harcar ve VS Code terminal komutu için onay isteyebilir. Betikler doğrudan da çalıştırılabilir: `sh skills/replay/replay.sh --help`.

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
   node copilot_log_player.mjs ~/.copilot/session-state/<oturum-id>/events.jsonl -o egitim.html
   ```

   İsteğe bağlı başlık: `--title "Ekibimizin eğitimi"`.

**Hemen denemek için** (Copilot CLI gerekmez):

```bash
node copilot_log_player.mjs examples/demo-events.jsonl -o demo.html
```

### Aylık kredi hakkı

Planınızın aylık AI kredisi hakkını verirseniz, maliyetler bu hakkın ne kadarı olduğuyla birlikte gösterilir. Belgeye göre Pro 1.500, Pro+ 7.000 kredi; Business ve Enterprise için hak kuruluşa göre değişir.

```bash
node copilot_log_player.mjs <events.jsonl> --monthly-credits 1500 -o egitim.html
```

### Uzun oturumlar

Bir oturumda onlarca prompt olabilir. Hepsi sayfadaki prompt listesinde yer alır (başlığın yanındaki düğme; "Prompt 2 / 4" ve prompt'un metnini gösterir); yalnızca eğitimde kullanacaklarınızı almak için:

```bash
node copilot_log_player.mjs <events.jsonl> --list                # numaralarıyla listele
node copilot_log_player.mjs <events.jsonl> --prompts 2,5,9-11 -o egitim.html
```

0.3.0'a kadar seçeneklerin adları Türkçeydi (`--promptlar`, `--baslik`, `--aylik-kredi`, `--guzel`; betiklerde `--oturumlar`, `--acma`); bu adlar hâlâ çalışır.

### Belirli bir adıma link

Sayfa adresine eklenen parametrelerle doğrudan bir örnek, seviye ve adım açılır (hepsi isteğe bağlı):

```
egitim.html#example=3&level=4&step=8&panel=0&notes=0&theme=light&present=1&view=map&lang=tr
```

Parametreler: örnek, seviye, adım, alt panel, açıklama notları, tema, sunum modu, görünüm (`sequence` ya da `map`), dil. `guide=1` rehberi açar. 0.3.0'a kadar adları Türkçeydi (`ornek`, `seviye`, `adim`, `aciklama`, `tema`, `sunum`, `gorunum` ile `harita`/`sira`, `dil`); eski linkler hâlâ çalışır.

Adres sayfayı da izler: adım değiştikçe adresteki `example`, `level` ve `step` yeniden yazılır. Sayfayı yenilediğinizde aynı adımda kalırsınız; adres çubuğundaki adres her zaman ekrandaki yeri gösterir.

## İki görünüm

- **Sequence diagram** (varsayılan): katılımcılar sütunlarda, zaman yukarıdan aşağı akar; bütün adımlar aynı anda görünür.
- **Harita:** katılımcılar 2D yerleşimde sabit durur (siz solda, harness ortada, LLM sağda, tool'lar altta, hook'lar ve yan model üstte). Her adımda yalnızca o adımın oku yanar; geçmiş oklar soluk kalır, sıradakiler görünmez. Aynı ok tekrar tekrar yandığı için agent loop'un döngü olduğu daha kolay görülür: soluk okların yanındaki `×2`, `×3` rozetleri o okun kaç kez kullanıldığını sayar. Seviye 3'ten itibaren LLM çağrısının etiketinde giden context'in büyüklüğü de yazar.

İkisi arasında `G` tuşuyla ya da üstteki düğmeyle geçilir; seçilen adım ve alt panel aynı kalır.

![Harita görünümü: üçüncü LLM çağrısı, geçmiş oklarda ×2 rozetleri](docs/harita.svg)

<sub>Görseli yeniden almak için: `#example=2&level=3&step=10&view=map&panel=0&theme=light&lang=tr`, tarayıcıda hareket azaltma açıkken (Edge/Chrome: `--force-prefers-reduced-motion`), yoksa oku izleyen nokta yarı yolda yakalanır.</sub>

## Seviyeler

| Seviye | Görünen sütunlar | Ne eklenir |
|---|---|---|
| 1 · LLM ile konuşma | Geliştirici, Copilot CLI, LLM | İstek → LLM → yanıt. System prompt tek satır "gizli system prompt" olarak görünür. Eklenen görsel gösterilir; Esc ile durdurulan istek "durduruldu" adımıyla biter. |
| 2 · Agent loop | + Tools | tool_call → tool → sonuç → tekrar LLM. Skill / VS Code / MCP tool'ları ve subagent'lar da "Tools" sütununda. Son adımda tool'ların dokunduğu dosyalar listelenir. |
| 3 · Context | (aynı) | Token çubuğu, cache kullanımı, AI kredisi maliyeti, LLM'in ve her tool'un ne kadar sürdüğü, system prompt'un bölümleri, CLI'ın prompt'a eklediği metinler, modelin düşünce özeti, otomatik modun o prompt için modeli nasıl seçtiği (logdaki gerekçe ve puanlar), cache'in neden baştan başladığı (model ya da system prompt değişti) |
| 4 · Skill & MCP | + Skill, VS Code, MCP, Subagent | SKILL.md'nin yüklenmesi, `tool_search_tool`, MCP sunucusu (kutu son çağrılan sunucunun adını gösterir; birden fazlaysa sayılı bir yığın olur, tıklayınca hepsi tool'larıyla listelenir), subagent'ın kendi görevi ve LLM çağrıları |
| 5 · Hooks & dahası | + Hooks, Yan LLM | Tüm hook'lar (girdi/çıktı), ana modelden ayrı çalışan küçük modeller |

İpucu: Seviye 1'i tool kullanmayan bir örnekle (ör. "merhaba") anlatın; tool'lu örnekler Seviye 2'den itibaren anlamlıdır.

Sayfa bir tarayıcıda ilk kez açıldığında kısa bir rehber kendiliğinden gelir: adımlar arasında nasıl gezileceğini söyler, seçili örnekte her seviyenin ne eklediğini listeler (sütunlar ve adım sayıları logdan sayılır); dili, prompt'u, seviyeyi ve görünümü seçtirir. Her seçim arkadaki sayfayı hemen değiştirir; "Başla" rehberi kapatır. Sonrasında `?` ile açılır. Adresinde parametre olan sayfada kendiliğinden açılmaz.

## Tuşlar

| Tuş | İşlev |
|---|---|
| `←` `→` / `Space` | Önceki / sonraki adım |
| `Shift` + `←` `→` | Önceki / sonraki LLM çağrısı (context'i hızlı karşılaştırmak için) |
| `Home` `End` | İlk / son adım |
| `1` – `5` | Seviye |
| `P` / `Shift` + `P` | Sonraki / önceki prompt; üstteki prompt düğmesi hepsinin listesini açar |
| `/` | Oturumda ara: adımlar, mesajlar, tool çıktısı (prompt listesinin üstündeki alan); aranan sözcükler açılan adımda işaretlenir |
| `G` | Görünüm: sequence diagram ↔ harita |
| `F` | Sunum modu (tam ekran + büyük yazı) |
| `+` `−` | Sunum modunda yazı boyutu |
| `T` | Tema: otomatik → açık → koyu |
| `L` | Dil: Türkçe ↔ İngilizce (`locales/` içindeki diller arasında sırayla) |
| `H` | Alt paneli gizle / göster |
| `N` | Açıklama notlarını gizle / göster (sayılar ve tablolar kalır) |
| `A` | Alt paneldeki tüm mesaj kutularını ve ayrıntıları aç / kapat (adımlar arasında korunur) |
| `?` | Rehberi aç: sayfanın ne olduğu, seçili örnekte her seviyenin ne gösterdiği, iki görünüm ve bu kısayol listesi (üstteki `?` düğmesi de açar) |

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

**Olası gizli anahtarlar maskelenir.** Bilinen biçimlerdeki API anahtarları ve token'lar (GitHub, OpenAI, Anthropic, AWS, Google, Slack), JWT'ler, private key blokları ve URL içindeki parolalar hem sayfada hem `/replay`'in gömdüğü logda `[REDACTED]` olarak yazılır. Yalnızca bu biçimler tanınır: düz yazılmış bir parola, müşteri adı ya da iç ağ adresi tanınmaz. `--no-redact` (Node üreticisi ve iki betik) hepsini olduğu gibi bırakır. **Görseller maskelenmez:** eklediğiniz ya da bir tool'un açtığı görsel sayfada olduğu gibi yer alır.

**`/replay` ile üretilen sayfa daha fazlasını taşır:** log ayrıştırılmadan, olduğu gibi gömülür. Sayfada gösterilmeyenler de (system prompt'un tam metni, şifreli düşünce blokları, ev dizini yolları) dosyanın içindedir. Böyle bir sayfayı paylaşmak, oturum logunu paylaşmak demektir. Paylaşılacak bir sayfa için Node üreticisini (`node copilot_log_player.mjs`) kullanın.

## Sınırlar

- `events.jsonl` biçimi GitHub tarafından belgelenmemiştir ve sürümle değişebilir. Copilot CLI `1.0.114` ve VS Code'un yazdığı bir `1.0.122` loguyla test edildi; daha eski sürümlerde hook, skill ve MCP olayları bulunmayabilir.
- Subagent'lar (arka planda çalışma, hata, bildirim ve `read_agent` dahil) gerçek bir logla test edildi. Tek yanıtta gelen birden çok tool çağrısı ve izin verilmediği için reddedilen tool çağrıları (onaylayacak kimse yok ya da bir ret kuralı) gerçek bir `1.0.128` loguyla test edildi; elle verilen onay ve ret, plan modu, görsel ekleri ve Esc ile durdurulan istek gerçek `1.0.129` loglarıyla test edildi. Agent çalışırken gönderilen mesajlar, `!komut`lar, autopilot, `/after`, `/rewind`, `/fork`, custom agent ve arka planda bırakılan shell komutları gerçek `1.0.128` loglarıyla test edildi.
- `/replay` betikleri macOS'ta ve Windows'ta (`replay.ps1`, Windows PowerShell 5.1) denendi. BT'nin Group Policy ile PowerShell çalıştırma politikası dayattığı makinelerde betik çalışmayabilir.

## Dosyalar

```
copilot_log_player.mjs        Oynatıcıyı üretir (ana giriş noktası)
copilot_log_parser.js         Ayrıştırıcı (Node'da ve tarayıcıda çalışır)
copilot_player_template.html  Oynatıcının HTML/CSS/JS şablonu
locales/tr.json, en.json      Arayüzün bütün metinleri, dil başına bir dosya
plugin.json, skills/replay/   Copilot plugin'i: /replay skill'i ve betikleri
.github/plugin/               marketplace.json: bu repo bir plugin marketplace'i olarak
examples/make_demo_log.mjs    Uydurma demo logu üretir
examples/demo-events.jsonl    Demo log (README görselleri bundan)
examples/demo-expected.json   Demo logdan beklenen ayrıştırıcı çıktısı (duman testi karşılaştırır)
tests/smoke.test.mjs          Duman testi: node --test
tests/browser.test.mjs        Tarayıcı testi (aynı komut; kurulu Edge ya da Chrome ister, yoksa atlanır)
docs/                         README görselleri ve svg_wrap.mjs
```

## Lisans

[MIT](LICENSE)
