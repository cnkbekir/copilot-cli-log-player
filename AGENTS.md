# AGENTS.md: bu repoda çalışmak için rehber

Kullanıcıya yönelik tanıtım `README.md`'de. Bu dosya, kodu değiştirecek bir geliştirici ya da kodlama agent'ı içindir.

## Ne yapıyor

GitHub Copilot CLI'ın oturum logunu (`~/.copilot/session-state/<id>/events.jsonl`, satır başına bir JSON olay) okuyup **tek dosyalık, bağımlılıksız bir HTML eğitim oynatıcısı** üretir. Hedef kullanım: bir eğitmenin projeksiyonda ←/→ ile adım adım anlatması.

- Node 18+, bağımlılık yok (`package.json` da yok). Üretilen HTML internet gerektirmez (CDN, font, kütüphane yok).
- **Tek ayrıştırıcı:** `copilot_log_ayristirici.js`. Hem Node üreticisi (`copilot_log_player.mjs`) hem tarayıcıdaki plugin yolu onu kullanır. Aralık 2026'ya kadar bir Python sürümü de vardı (son hâli oynatıcı reposunda `4edec84`'te); JS ondan birebir aynı veriyi üretecek biçimde yazıldığı için Python'u taklit eden yardımcılar hâlâ duruyor: uzunluk kod noktası sayısıdır (`L`, `dilim`), `round` yarımı çifte yuvarlar (`yuvarla`), JSON metni `pyJson`, `x or y` boş liste/sözlüğü de yanlış sayar (`veya`, `dogru`), logda `30000.0` diye yazılmış sayılar `PyFloat` olarak korunur. Bunlar çıktıyı belirler; değiştirmek isterseniz `examples/demo-beklenen.json`'daki farkı bilerek kabul edin.
- **Plugin (`plugin.json`, `skills/replay/`):** Agent Plugins 1.0 biçimi. `/replay` skill'i (0.2.0'a kadar adı `/oynat`'tı) modele betiği çalıştırtır; `replay.sh` (awk) ve `replay.ps1` (Windows PowerShell 5.1 uyumlu, UTF-8 BOM'lu kaydedilmeli) şablondaki `//__AYRISTIRICI__`, `//__OLAYLAR__`, `//__AYARLAR__`, `//__DILLER__` işaret satırlarını dosyalarla değiştirir (`//__DILLER__` yerine `{"en": <en.json>, "tr": <tr.json>}`, dosya adına göre sıralı); ham logdaki `<` `\u003c` yazılır (JSON değeri değişmez, sayfa bozulamaz). Veri tarayıcıda `olaylardanVeri()` ile kurulur. Betikler kökteki şablona, ayrıştırıcıya ve `locales/` klasörüne `../..` ile ulaşır; bu dosyaları taşırsanız betikleri de güncelleyin.
- Arayüz **Türkçe ve İngilizce**; kod, yorumlar ve komut seçenekleri Türkçe. Ayrıştırıcı cümle yazmaz, mesaj anahtarı ve parametre yazar (`{"k": "...", "p": {...}}`); metinler `locales/<dil>.json` dosyalarından gelir ve şablonda gösterim anında biçimlenir (aşağıda "Dil ve mesaj biçimi").

## Dosyalar ve veri akışı

```
events.jsonl
   │  oku()           satırları JSON olaylara çevirir
   │  promptlaraBol() olayları kullanıcı prompt'larına böler
   ▼
uret()               her prompt için "adım" listesi kurar   (hepsi copilot_log_ayristirici.js)
   │  json → copilot_player_template.html içindeki /*__DATA__*/null yerine
   ▼
tek dosya HTML (veri + CSS + vanilla JS)
```

| Dosya | Görev |
|---|---|
| `copilot_player_template.html` | Oynatıcının tamamı. Veri `const DATA = /*__DATA__*/null \|\| olaylardanVeri();` satırına gömülür; bu yer tutucuyu ve üstteki dört işaret satırını değiştirmeyin. Dil dosyaları `<script type="application/json" id="diller">` bloğuna, biçimleyici `<script id="bicim">` bloğundadır. |
| `locales/tr.json`, `locales/en.json` | Arayüzün ve ayrıştırıcı mesajlarının bütün metinleri, iç içe anahtarlarla. İki dosyada anahtarlar ve yer tutucular aynı olmalı (test denetler). |
| `copilot_log_ayristirici.js` | Ayrıştırıcı: `oku`, `promptlaraBol`, `uret(events)` → `{model, oran, promptlar:[{no, metin, ozet, adimlar:[...]}]}`, `kredi(u)` maliyet tablosu (satır başına `tip`: `input`, `cache_read`…), `temizle` (ev dizini → `~`), `sistemBolumleri` (sistem prompt'unu üst düzey XML bölümlerine ayırır). UMD: Node'da `require`, tarayıcıda `CopilotAyristirici`). İçinde script bitiş etiketi ve HTML yorum başlangıcı geçmemeli (yorumlarda da); test denetler. |
| `copilot_log_player.mjs` | Ana giriş, Node ile üretici: `--list`, `--promptlar`, `--baslik`, `--aylik-kredi`, `-o`, `--json [--guzel]` (yalnızca veri, mesaj nesneleriyle). `--list` ve `--promptlar` Türkçe düz metin basar. |
| `plugin.json`, `skills/replay/` | Copilot plugin'i: `SKILL.md` (İngilizce; model kullanıcının dilinde yanıt verir), `replay.sh`, `replay.ps1`. Çıktı `~/.copilot/oynatici/<id>.html`. |
| `.github/plugin/marketplace.json` | Repoyu bir plugin marketplace'i yapar (`source: "./"`, plugin repo kökünde). Sürümü `plugin.json` ile aynı tutun. Kullanıcıya görünen bir değişiklikte (ör. komut adı) ikisini birlikte yükseltin. |
| `README.md`, `README.tr.md` | İngilizce ve Türkçe README; birini değiştirirseniz ötekini de. |
| `examples/make_demo_log.mjs` | Tamamen uydurma demo log üretir (`examples/demo-events.jsonl`). README görselleri bundan. |
| `examples/demo-beklenen.json` | Demo logdan beklenen ayrıştırıcı çıktısı. Duman testi her seferinde bununla karşılaştırır. |
| `tests/duman.test.mjs` | Duman testi (`node --test`). |

### Adım (step) yapısı

```json
{"from": "cli", "to": "llm", "seviye": 1, "etiket": {"k": "llm.call.label", "p": {"n": 2}},
 "baslik": {"k": "llm.call.title", "p": {"n": 2}}, "aciklama": {"k": "llm.call.text", "p": {...}},
 "tur": "llm|donus|arac|hook|ana|normal", "detay": [ blok, ... ]}
```

- `etiket`, `baslik`, `aciklama`, detay bloklarının `etiket`'i ve özet tablosu hücreleri gibi çevrilecek her alan bir **mesaj nesnesidir** (`{k, p}`, ayrıntı: "Dil ve mesaj biçimi"). Logdan gelen içerik (prompt metni `promptlar[].metin`, tool çıktısı, dosya yolu, model adı) düz metindir; bir alan ikisinden biri olabilir, şablondaki `tx()` ikisini de çizer.

- Sütunlar (katılımcılar): `user, cli, hooks, llm, side, tools, skill, host, mcp, agent`. `host` = VS Code tarafındaki dış araçlar (`external_tool.*`), `side` = ana modelden ayrı küçük model (`model.*` olayları), `agent` = alt agent.
- `seviye` (1–5), adımın en erken hangi seviyede görüneceğidir. Şablondaki `lane()`, seviye 4'ün altında `skill/host/mcp/agent` sütunlarını `tools`'a katlar; akış hiçbir seviyede kopmaz.
- **Sıralama:** her adım üretilirken bir olay sırası anahtarı alır (`_k`) ve prompt'un adımları sonunda buna göre (kararlı) sıralanır. Bir LLM turunda üretilen adımlar o turun `assistant.turn_start` sırasını paylaşır (iç sıraları korunur); alt agent adımları, hata ve kalan hook'lar kendi olay sıralarında yer alır; son "yanıt" adımı her zaman sondadır.
- `model` (isteğe bağlı): o LLM çağrısını gerçekte yapan model. Ana çağrılarda `session.usage_record.usage.modelDisplayName` (yoksa `model`), subagent çağrılarında kendi kullanım kaydı, yan modelde `model.turn_started`. Kullanım kaydı olmayan başarısız subagent çağrısında istenen model, `{"k": "model.requestedNotRun", "p": {"model": …}}` olarak ("… (istendi, çalışmadı)"). LLM'den dönen adımlar (tool_call, yanıt) modeli kendilerinden önceki son çağrıdan devralır. Şablon bunu alt panelde "Model:" satırı olarak, LLM/Yan LLM kutusunun alt yazısında da o ana kadarki son çağrının modeli olarak gösterir; otomatik modda ve subagent'larda model değiştiği için oturum düzeyindeki `DATA.model` tek başına yetmez.
- `detay` blokları: düz metin `{etiket, metin, vurgu?, seviye?}`, LLM girdisi `{tur:"baglam", ...}`, özet tablo `{tur:"ozet", etiket, satirlar:[[k,v]], seviye}`. `metin` logdan geliyorsa düz metin, kısaltılmışsa `content.truncated` / `content.moreLines` mesajıdır (`text` parametresi asıl içerik).

### Dil ve mesaj biçimi

**Mesaj nesnesi:** `{"k": "tool.run.title", "p": {"name": "bash"}}` (en.json: `"Tool runs: {name}"`). `k`, `locales/<dil>.json` içindeki noktalı yoldur; `p` isteğe bağlıdır. Parametre değeri sayı, metin, mantıksal değer, dizi (" · " ile birleşir) ya da yine bir mesaj nesnesi olabilir. Ayrıştırıcıda `M(k, p)` ile kurulur. **Sayılar biçimlenmeden** yazılır; biçimi dil dosyası seçer. Logda `1.0` diye yazılmış sayılar `S(v)` ile metin olarak gelir ve `{x, number}` ile basamakları korunarak dilin ondalık ayracıyla yazılır.

**Dil dosyası biçimi** (ICU MessageFormat'ın küçük bir alt kümesi, şablondaki `<script id="bicim">`, `CopilotBicim`):

| Yazım | Anlamı |
|---|---|
| `{ad}` | Parametre. Mesaj nesnesiyse o dilde çizilir; sayıysa `String(n)`; `<geçici dosya>` işareti `content.tempFile` ile değiştirilir. |
| `{n, number}` | Dilin sayı biçimi (gruplu). |
| `{n, number, integer\|credits\|usd\|usdmin2\|seconds\|percent}` | Tamsayı; 3 ondalık (AI kredisi); en çok 2 anlamlı basamaklı dolar; en az 2 ondalıklı dolar; 1 ondalık saniye; en çok 3 ondalıklı yüzde. Hepsi yarımı çifte yuvarlar (`halfEven`), eski Python çıktısıyla aynı. |
| `{n, number, ::.00##}` | En az 2, en çok 4 ondalık. |
| `{n, plural, =0 {…} one {# öğe} other {# öğe}}` | `Intl.PluralRules`; `#` sayının kendisi (gruplu). |
| `{x, select, true {…} harness {…} other {…}}` | Metin ya da mantıksal değere göre seçim. |

Kesme işareti (`'`) düz karakterdir, ICU'daki gibi kaçış başlatmaz. Dil dosyasının kendi bilgileri `lang.name`, `lang.short` (düğme), `lang.intl` (`Intl` yerel kodu), `lang.switchTo` (düğmenin ipucu), `lang.current` (dil değişince `#live`). Arayüzün sabit metinleri `ui.*`, `level.*`, `lane.<sütun>.name|sub`, `role.*`, `theme.*` altındadır.

**Yeni bir dil eklemek:** `locales/en.json`'u `locales/<kod>.json` olarak kopyalayın, değerleri çevirin (anahtarları ve `{…}` içindeki parametre adlarını değil; `plural` dallarını dilin kurallarına göre `one`/`few`/`many`… ile değiştirebilirsiniz), `lang.*` alanlarını doldurun. Başka bir şey gerekmez: Node üreticisi ve iki betik klasördeki bütün `*.json` dosyalarını gömer, şablon dili tarayıcının diline göre seçer, `L` ve dil düğmesi diller arasında sırayla dolaşır. `node --test` anahtarların ve yer tutucuların her dilde aynı olduğunu denetler. Başlığın sığdığını (aşağıda) o dilde de kontrol edin.


### LLM'e giden mesaj listesi nasıl kuruluyor

Logda "LLM'e giden istek" tek bir olay olarak **yoktur**. Her `assistant.turn_start` için, ondan önceki tüm `user.message` (`transformedContent`), `assistant.message` (metin + `toolRequests`), `tool.execution_complete`, `skill.invoked` ve `system.notification` olayları sırayla toplanır. Alt agent'a ait olaylar (`agentId` taşıyanlar) ana konuşmaya girmez; alt agent'ın çağrıları kendi olaylarından ayrıca kurulur. Bir önceki çağrıdan sonra eklenenler `yeni: true` olur.

### Token sayıları: ölçülen ve tahmin edilen

| Değer | Kaynak |
|---|---|
| Çağrı girdisi/çıktısı, önbellekten okunan/yazılan | `session.usage_record.usage` (ölçülmüş) |
| Araç tanımları | `toolTokenCount`, `availableToolCount` (ölçülmüş) |
| Context window sınırı | `maxPromptTokens` (çağrı başına; ana model ve subagent farklı olabilir, ör. gpt-6-luna 272 bin, MAI Code 2 Flash 922 bin). Şablonda özet satırında "Context window: %N dolu". Eski loglarda yok → gösterilmez. |
| Sistem prompt'u | İlk çağrıdaki `inputTokens − toolTokenCount` (o anda geçmiş yok) |
| Karakter/token oranı | `(len(system) + len(ilk transformedContent)) / sistem_token` |
| Bölüm ve mesaj token'ları | Karakter ÷ oran (**tahmin**; arayüzde `≈` ile gösterilir) |
| Skill listesi | `<available_skills>` bloğu, her skill'in `<location>` etiketine göre (sdk, project, plugin, user, mcp) ayrı satır (`skill_gruplari`). Plugin adı ve tool şemaları logda yok: plugin ve MCP sunucusu başına token çıkarılamaz. Şablon en büyük 14 bölümü ve skill satırlarını gösterir, kalanları tek satırda toplar. |
| Konuşmanın görünmeyen kısmı | Ölçülen konuşma (`girdi − araç tanımları − sistem`) − görünen mesajların tahmini. `olcekle()` bunu ayrı bir `rol:"gizli"` satırı yapar; tahmin ölçülenden büyükse tahminleri orantılı küçültür. Böylece mesajların toplamı her çağrıda ölçülen değere eşittir. |
| Maliyet | `copilotUsage.tokenDetails`: `tokenCount × costPerBatch / batchSize` = nanoAIU. `totalNanoAiu` ile tutarlı olduğu doğrulandı. |
| AI kredisi / dolar | nanoAIU ÷ 10⁹ = AI kredisi (GitHub Copilot SDK belgesindeki örnek; belge "faturayla doğrulayın" der), 1 kredi = 0,01 $ (fatura belgesi). `--aylik-kredi` verilirse aylık hakka oran. Bu dönüşümleri değiştirirseniz kaynağı arayüzdeki nota da yazın. |

## Logdaki tuzaklar (bunlar daha önce hata çıkardı)

1. **Prompt'u başlatan hook'lar `user.message`'tan önce gelir** (`userPromptSubmitted`, `userPromptTransformed`). `promptlara_bol` bu yüzden bir prompt'u `agentStop` hook'unun `hook.end` olayında kapatır ve aradaki olayları bir sonraki prompt'a ekler.
2. **`session.usage_checkpoint`, prompt'u kapatan `agentStop`'tan SONRA yazılır.** Bu yüzden bölme kuralı onu bir sonraki prompt'a atar. Premium istek farkı için prompt'un son olayından sonraki **ilk** checkpoint ile kullanıcı mesajından önceki **son** checkpoint karşılaştırılır.
3. **Oturum yeniden açılabilir** (`session.shutdown` → `session.resume`). Bir prompt'un olaylarında `session.resume` varsa öncesi (ör. `sessionEnd` hook'u) o prompt'a ait değildir.
4. **`preMcpToolCall` hook'unun girdisinde `toolCallId` yoktur.** Zamanca en yakın MCP `tool.execution_start` olayına bağlanır. Paralel MCP çağrılarında yanlış eşleşebilir (henüz örnekle test edilmedi).
5. **MCP araçları** `tool.execution_start` içinde `mcpServerName`, `mcpToolName`, `mcpTransport` ile tanınır. VS Code tarafı araçları ise aynı `toolCallId` ile bir `external_tool.requested` olayı olmasından tanınır.
6. **Büyük araç sonuçları** logda yalnızca "Output too large… Saved to: /var/folders/…" olarak durur. `temizle()` bu yolu `<geçici dosya>` yapar.
7. **Eski CLI sürümlerinde** (2026 baharı öncesi) hook, skill, MCP ve `cacheWriteTokens`/`copilotUsage` alanları yoktur. Kod bu alanlar yoksa ilgili bölümleri göstermez; **çökmemelidir**.
8. **Şifreli düşünce blokları:** `assistant.message.encryptedContent` (yanıt başına 6–18 bin karakter; 1.0.122 ve sonrasında `reasoningBlocks.blocks[].encrypted_content`, ≈9 bin karakter; `reasoningOpaque` yalnızca bloğun 488 karakterlik kimliği; ikisini de `sifreli_dusunce()` tanır) sonraki çağrılara geri gönderilir ama okunamaz. Ölçülen konuşma token'ı ile görünen mesajlar arasındaki büyük farkın (gerçek logda ~%60) ana kaynağı budur.
9. **`ask_user` aracı:** LLM kullanıcıya soru sorar; cevap `human_response.recorded` olayı olarak gelir (aynı `toolCallId`). Oynatıcı bunu Geliştirici sütununa giden "soru" ve geri dönen "cevap" okları olarak gösterir.
10. **Başlamayan / bitmeyen araçlar:** `toolRequests`'te olup `tool.execution_start` olmayan çağrılar "(çalışmadı)" (reddedilmiş, hook engellemiş ya da iptal), başlayıp `tool.execution_complete` olmayanlar "sonuç yok", `success: false` olanlar "hata" olarak gösterilir.
11. **Bir LLM turu birden fazla `assistant.message` içerebilir** (ör. önce boş içerikli düşünce parçaları, sonra metin). Turlar `assistant.turn_start`/`turn_end` arasındaki mesajlar toplanarak kurulur (`turlar()`, `birlesik()`); mesajları turlarla sırayla eşlemek yanlış sonuç verir.
12. **Alt agent olayları üst düzeyde `agentId` taşır.** Alt agent'ın görevi de bir `user.message`'tır (`source: "agent-…"`); yeni prompt açmamalıdır. `promptlara_bol` bu olayları, `subagent.started` olayının geldiği prompt'a ekler (ana agent'ın turu kapandıktan sonra gelseler bile).
13. **Alt agent arka planda çalışabilir.** `task` aracı hemen "Agent started in background" sonucuyla döner; ana agent turunu bitirir (`agentStop`). Alt agent bitince CLI `system.notification` (`kind.agentId`) gönderir, sonra **LLM çağrısı olmadan** kendisi bir `read_agent` çağrısı ekler (turn dışında yazılan `assistant.message`, `toolCallId` UUID biçiminde) ve ana agent için yeni bir tur açar. Bildirim, alt agent'ı başlatan prompt'u yeniden açar.
14. **Alt agent başka bir modelde çalışabilir** (`session.usage_record.usage.model`, otomatik modda ayarlardaki modelden farklı olabilir). Karakter/token oranı bu yüzden alt agent'ın kendi ilk çağrısından ayrıca hesaplanır.
15. **Hatalar:** `session.error` (ör. `400 model_not_supported`) ve `subagent.failed`. Başarısız alt agent'ın turu için `session.usage_record` yoktur.
16. **Cache'e yazma ücreti 0 olan modeller** (ör. MAI Code 2 Flash): `tokenDetails` içinde `cache_write` satırının `costPerBatch` değeri 0'dır ve `cacheWriteTokens` da 0 yazılır; cache'e giren kısım `input` satırında normal fiyattan ödenir, sonraki çağrı onu `cache_read` olarak okur. Şablondaki `yazmaUcretsiz()` bunu birim fiyattan anlar; cache çubuğunda "Cache'siz" yerine "Normal girdi" der ve "yazma fiyatı ödenir" notunu göstermez. Demo logda subagent'ın modeli (`SUB_PRICE`) böyledir.
17. `events.jsonl` biçimi GitHub tarafından belgelenmemiştir. Copilot CLI `1.0.114` ile test edildi; VS Code Agent Host'un yazdığı `1.0.122` logu (11 Aralık 2026) da işlendi.
18. **VS Code Agent Host da aynı yere yazar:** `~/.copilot/session-state/<id>/events.jsonl`; istemci yalnızca aynı klasördeki `workspace.yaml`'da (`client_name: vscode-agent-host`) yazar, olaylarda yoktur (`session.start.clientName` boş). Oynatıcı yalnızca `events.jsonl` okuduğu için Harness kutusu her zaman "Copilot CLI" der.
19. **1.0.122'de gelen olaylar:** `session.tool_baseline` (`model`, `surface`, `tools: [{name, deferred}]`: oturum başındaki tool listesi ve hangilerinin ertelendiği; ana agent'ın her çağrısına o çağrının kullanım kaydından önceki son liste `tool_listesi: {yuklu, ertelenen}` olarak bağlanır, şablonda "Tool listesi" açılır kutusu; subagent'larda yok. Demo logda ui-docs MCP tool'ları ertelenir, tool sayısı bu yüzden 24) ve `session.info` (`infoType`, `message`; bilerek gösterilmez). `session.auto_mode_resolved` artık `selectionReason`, `categoryScores`, `candidateModels`, `availableModels` taşır.
20. **Aynı skill ikinci kez yüklenince** (ör. `/replay` skill'i yükledikten sonra model `skill` tool'unu yine çağırırsa) log içeriği yeniden yazmaz: `skill.invoked_ref` yalnızca `contentId` (`sha256:…`), `contentLength`, `trigger` (`agent-invoked`) taşır; ardından gelen `skill.context_delivered_ref` içeriğin context'e yine girdiğini gösterir. İçerik, aynı ad ve uzunluktaki önceki `skill.invoked`'dan alınır (hash denetlenmez); bulunamazsa yalnızca uzunluk gösterilir. İlk görüldüğü yer: VS Code Copilot harness'ı, 11 Aralık 2026.

## Şablon (HTML/JS) kuralları

- **Durum:** `st = {p, lvl, i}` (örnek, seviye, adım), `ui = {theme, zoom, panelGizli, panelH, tumuAcik, notGizli, gorunum, dil}`.
- **Dil (`ui.dil`: dil dosyasının adı, ör. `tr`, `en`):** varsayılanı `navigator.languages` sırasıyla, ilk eki dil dosyalarından birine uyan (`tr-TR` → `tr`; hiçbiri uymazsa `en`), sonra localStorage, en son `#dil=` (yalnızca var olan bir dil kabul edilir). `L` tuşu ve `btn-dil` düğmesi diller arasında sırayla dolaşır; düğme sıradaki dilin `lang.short`'unu gösterir, tek dil varsa gizlenir. `applyDil()` sabit metinleri (ve `<html lang>`), `render()` geri kalanı yeniden yazar. Veri dile bağlı değildir: beklenen çıktı tek, çizim anında biçimlenir. Yardımcılar: `t(k, p)` arayüz metni, `tx(v)` veriden gelen değer (mesaj nesnesi ya da logdan gelen düz metin), `nf(n, stil)` ve `fmt(n)` sayı. **Arayüze ya da ayrıştırıcıya yeni bir metin eklerseniz anahtarını bütün dil dosyalarına ekleyin**; duman testi şablonda ve demo verisinde kullanılan her anahtarın her dilde olduğunu, İngilizcede Türkçe harf kalmadığını denetler (şablondaki anahtarları düzenli ifadeyle bulur: `t("…")` biçiminde yazın). Kullanıcının “tırnak içindeki” sözleri ve logdan gelen içerik çevrilmez. `diller` ve `bicim` bloklarında script bitiş etiketi ve HTML yorum başlangıcı geçmemeli.
- **İki görünüm:** `ui.gorunum` `"sira"` (sequence diagram, varsayılan) ya da `"harita"` (2D). `render()` harita modunda `renderHarita()`'yı çağırır; sayaç, `#live` ve alt panel iki görünümde ortak `renderOrtak()`'tan geçer. Harita yerleşimi `HARITA` tablosundaki sabit merkezlerdir (Excalidraw sahneleriyle aynı düzen); yeni bir sütun eklerseniz oraya da konum verin. Oklar kutu merkezinden değil, hedefe bakan kenardaki portlardan çıkar (`portlar`, `kenarYolu`): farklı sıralar arasında alt/üst kenardan S eğrisi, yan yana kutular arasında düz çizgi, aynı sırada arada kutu varsa altından U. Bir kenardaki portlar komşuların soldan sağa sırasına göre eşit dağıtılır; bu yüzden aynı kenardan çıkan oklar kesişmez. Karşı yönde de ok varsa gidiş ve dönüş sabit bir kaymayla paralel ilerler; etiket okun kendi tarafına itilir. Geçmiş oklarda `×N` rozeti o okun o adıma kadar kaç kez kullanıldığını gösterir (rozet de okun kendi tarafında; şimdiki okta rozet yok, etiketi var). Seviye 3+ LLM çağrısı etiketine `baglam.toplam` "· N bin token" olarak eklenir. Kutular `lane()` ile hesaplandığından seviye katlaması iki görünümde aynıdır. Şimdiki oku izleyen nokta SMIL `animateMotion`'dır; CSS'teki hareket azaltma kuralı SMIL'i durdurmadığı için `REDUCED` doluysa hiç eklenmez. SVG'de renkler `fill="var(..)"` özniteliğiyle değil `style` ile verilmeli. localStorage anahtarları `copilot-player`, `copilot-player-ui`; her erişim `try/catch` içinde.
- **URL ile açılış** (`#ornek=&seviye=&adim=&panel=&aciklama=&tema=&sunum=&gorunum=&dil=`) localStorage'dan sonra uygulanır ve onu ezer. README görselleri bununla alınır.
- `render()` her adımda satırları **yeniden oluşturur**. Odak bilgisi satırlar silinmeden **önce** okunmalı (`hadRowFocus`), yoksa klavye odağı kaybolur.
- **Erişilebilirlik (ui-ux-pro-max incelemesiyle oturtuldu, bozmayın):**
  - Renk token'ları (`--c-*`) metin olarak da kullanılır; her iki temada zemine karşı en az 5:1. Yeni renk eklerken kontrastı hesaplayın.
  - Seçili düğmelerde yazı rengi `--on-accent`, renkli hap ve çubuklarda `--on-c` (koyu temada koyu yazı).
  - Satırlarda roving tabindex: yalnızca geçerli satır `tabindex=0`, `aria-current="step"`. Enter/Space ile seçilir.
  - Global Space/Enter işleyicisi, odak bir düğme/özet/`[role=button]`/`[role=separator]` üzerindeyken devreye girmez.
  - Ekran okuyucuya yalnızca `#live` bölgesi bildirir ("Adım n / m: başlık"); paneli `aria-live` yapmayın.
  - `prefers-reduced-motion` desteklenir; animasyon eklerseniz ona uyun.
  - İkonlar satır içi SVG, tek ikon ailesi (Phosphor çizgi stili), emoji yok. İkon düğmelerinde `aria-label` ve gerekiyorsa `aria-pressed` zorunlu.
- **Terimler:** Arayüz (iki dilde de), VS Code'un kendi terimlerini kullanır: harness, tool, tool call, subagent, context, cache, system prompt, agent loop. Genel kelimeler Türkçe kalır (çağrı, maliyet, düşünce). Yeni metin eklerken bu terimleri kullanın.
- **Türkçe metin:** Sayıya göre değişen eklerden kaçının (`%99'i` / `%99'u` yerine "%99 kadarı"). Sayıları kendiniz biçimlemeyin: mesaja ham sayıyı verin, dil dosyasında `{n, number}` ya da `plural` kullanın.
- Başlık 1100 px üzerinde tek satıra sığmalı; **sunum modunda da** (1,3 kat büyütmeyle etkin genişlik 1440 px'te ≈1108, 1100 px'te ≈846). Sığmadığında önce örnek listesi daralır (`header>label.group`, en az 110 px). Başlığa düğme eklerseniz 1100/1280/1440 px'te sunum modunda `header.scrollWidth === header.clientWidth` olduğunu kontrol edin. `body` ızgarasındaki `grid-template-columns: minmax(0,1fr)` bunun için gerekli; kaldırırsanız sayfa yatay taşar.

## Test yöntemi

0. **Duman testi** (bağımlılık yok, saniyenin altında): `node --test`. Demo logu uçtan uca işler; ayrıştırıcının çıktısını kayıtlı beklenen çıktıyla (`examples/demo-beklenen.json`) karşılaştırır; adım alanlarını, LLM adımlarında modeli, context toplamının ölçülenle tutarlılığını, şablondaki `ORDER`/`LANES`/`HARITA` uyumunu, HTML'e veri ve dil dosyalarının gömülmesini, dil dosyalarında anahtar ve yer tutucu eşliğini, kullanılan her anahtarın varlığını ve biçimleyiciyi denetler. `~/.copilot/session-state/*/events.jsonl` varsa gerçek logları da işler (çökme yok, İngilizcede Türkçe yok); yoksa o test atlanır. Tarayıcıda çizilenleri (harita okları, başlık taşması) denetlemez; onlar için 3. adım. Demo logu yeniden üretmez; `make_demo_log.mjs` çalıştırırsanız olay kimlikleri (id, toolCallId…) yeniden rastgele üretilir, bu değişikliği gerekmedikçe commit etmeyin.
   - **Beklenen çıktıyı güncellemek:** ayrıştırıcıda ya da demo logda bilerek bir şey değiştirdiyseniz `node copilot_log_player.mjs examples/demo-events.jsonl --json --guzel > examples/demo-beklenen.json`, ardından `git diff examples/demo-beklenen.json` ile farkın yalnızca beklediğiniz yerde olduğuna bakın.
1. **Demo logu yeniden üretin ve oynatıcıyı oluşturun:**
   ```bash
   node examples/make_demo_log.mjs
   node copilot_log_player.mjs examples/demo-events.jsonl -o /tmp/demo.html
   ```
2. **Yeniden düzenleme yaptıysanız çıktıyı karşılaştırın:** değişiklikten önce ve sonra aynı logla üretilen HTML'ler `cmp` ile birebir aynı olmalı.
3. **Tarayıcıda kontrol edin:** konsol hatası yok; ←/→, 1–5, A, H, T, F, G tuşları (harita görünümünde de); Tab ile satıra gelip Enter; seviye 3'te LLM çağrısı adımında token/önbellek/maliyet bölümleri; 1100, 1280 ve 1440 px genişlikte başlık taşması yok; açık ve koyu tema.
   - Uyarı: Yalnızca `#…` kısmı değişen bir adrese gitmek sayfayı yeniden yüklemez. Yeni üretilmiş dosyayı test ederken sayfayı yenileyin ya da adrese `?v=n` ekleyin.
4. **Gerçek bir logla da deneyin**, ama çıktısını **commit etmeyin**.
5. README görsellerini değiştirdiyseniz yalnızca demo logdan alın (komutlar README ve üst klasör notlarında). Her görselin iki sürümü var: `docs/<ad>.png` (`#dil=tr`, `README.tr.md`) ve `docs/<ad>-en.png` (`#dil=en`, `README.md`); adrese `dil=` yazın, yoksa headless tarayıcının diline göre seçilir. `docs/demo.gif` (İngilizce) ve `docs/demo-tr.gif`: 1440×860 kareler, `#ornek=2&seviye=3&adim=1…12`, ardından harita görünümünde 8–10; ffmpeg ile 1000 px, kare başına ≈1,7 sn. PNG'yi aldıktan sonra `node docs/svg_sar.mjs` çalıştırın: README PNG'yi değil, onu saran SVG'yi gösterir (VS Code'un plugin sayfası Markdown görselini gerçek boyutunda çizer ve HTML `<img>`'i siler; genişliği %100 olan SVG alana sığar). README'de görseli tabloya koymayın: tablo hücresinde bu SVG'ler daralır.

## Gizlilik ve commit kuralları

- **Gerçek oturum loglarını ve onlardan üretilen HTML'leri asla commit etmeyin.** `.gitignore`, `*.jsonl` ve `*.html` dosyalarını dışarıda tutar; istisnalar yalnızca `examples/demo-events.jsonl` ve `copilot_player_template.html`.
- Demo veride gerçek kullanıcı, repo, şirket veya yol adı kullanmayın (`/home/demo/projects/todo-app` gibi uydurma değerler kullanın).
- Commit yazarı `cnkbekir` ve GitHub noreply e-postası olmalı. Kişisel e-posta adresi hiçbir commit'te görünmemeli. Yeni klonda: `git config user.email 8302235+cnkbekir@users.noreply.github.com`. Push'tan önce `git log --format='%an <%ae>'` ile kontrol edin.
- Commit mesajları Türkçe, özellik başına ayrı commit.

## Yeni bir olay türü eklemek

`copilot_log_ayristirici.js`'deki `BILINEN_OLAYLAR` (ve `BILINEN_ONEKLER`) dışında kalan her olay türü, üretim sırasında terminale **uyarı** olarak basılır ve prompt'un son adımında (Seviye 5) "Oynatıcının göstermediği olaylar" tablosunda listelenir. Yeni bir türle karşılaşınca:

1. Gerçek bir logda olayın yapısına bakın; içeriği değil, anahtarları ve türleri yazdırın. Gösterilmeye değmeyen bir olaysa (oturum yönetimi, telemetri) yalnızca `BILINEN_OLAYLAR`'a ekleyin.
2. `uret()` içinde uygun yerde `add(from, to, seviye, etiket, baslik, aciklama, detay, tur)` çağırın; metinleri `M("anahtar", {parametreler})` ile verin ve anahtarları bütün `locales/*.json` dosyalarına ekleyin. Seviyesini öğretim sırasına göre seçin (hook ve yan model 5, skill ve MCP 4, bağlam ayrıntısı 3).
3. Yeni bir sütun gerekiyorsa şablondaki `LANES` ve `ORDER`'a ekleyin; düşük seviyelerde nereye katlanacağını `lane()` içinde belirleyin.
4. `examples/make_demo_log.mjs`'ye aynı olayı ekleyip demo logu yeniden üretin, beklenen çıktıyı güncelleyin ve testi çalıştırın.
