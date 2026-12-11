---
name: oynat
description: Copilot oturum logundan (events.jsonl) adım adım eğitim oynatıcısı üretir ve tarayıcıda açar. Kullanıcı /oynat yazdığında, "oturumu oynat", "logu göster", "bu oturumun oynatıcısını aç" dediğinde kullan.
---

# Oturum oynatıcısı

Bu skill, Copilot'un oturum logunu adım adım izlenen tek dosyalık bir HTML sayfasına çevirip varsayılan tarayıcıda açar. İşi bu skill'in klasöründeki betik yapar; sen yalnızca betiği çalıştırırsın.

## Ne yapacaksın

1. İşletim sistemine göre **tek bir** komut çalıştır. `<klasör>` bu skill'in klasörüdür ("Base directory for this skill" satırında yazar).
   - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File "<klasör>\oynat.ps1" <argümanlar>`
   - macOS / Linux: `sh "<klasör>/oynat.sh" <argümanlar>`
2. Argümanlar kullanıcının `/oynat`'tan sonra yazdıklarından gelir; hiçbiri zorunlu değildir:
   - argüman yok: en son oturum (yani şu anki oturum; son prompt bu `/oynat` isteğinin kendisi olur)
   - `2,5` ya da `3-6`: yalnızca bu numaralı prompt'lar
   - bir oturum kimliği ya da kimliğin başı (`be13ddda`): o oturum
   - bir `events.jsonl` dosya yolu: o dosya
   - `--oturumlar`: son 10 oturumu listeler (kimlik, tarih, sohbet adı). Kullanıcı "önceki oturum" ya da "hangi oturumlar var" derse önce bunu çalıştır, listeyi göster, hangisini istediğini sor.
3. Betik, ürettiği HTML dosyasının yolunu yazar ve sayfayı tarayıcıda açar. Kullanıcıya yalnızca bu yolu ve şu kısa notu söyle: sayfada ←/→ ile adım adım ilerlenir, 1–5 tuşları seviyeyi değiştirir.

## Yapmayacakların

- Üretilen HTML'i ya da `events.jsonl`'ı **okuma, özetleme**. Büyük dosyalardır, context'i boşuna doldurur; kullanıcı sayfayı tarayıcıda görecek.
- Betiği değiştirme, başka bir yere kopyalama, Python ya da Node ile ayrıca işlem yapma.
- Betik hata verirse hata mesajını olduğu gibi kullanıcıya göster; kendin düzeltmeye çalışma.

## Gizlilik notu

Sayfa, oturum logunun tamamını içerir (prompt'lar, dosya içerikleri, komut çıktıları). Kullanıcı sayfayı başkasıyla paylaşmak isterse bunu hatırlat.
