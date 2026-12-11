#!/bin/sh
# Copilot oturum logundan oynatıcı sayfası üretir ve tarayıcıda açar (macOS, Linux).
# Python ya da Node gerekmez: betik yalnızca dosyaları birleştirir, log tarayıcıda ayrıştırılır.
#
# Kullanım:
#   sh replay.sh                      en son oturum
#   sh replay.sh 2,5                  en son oturumun 2. ve 5. prompt'u (3-6 gibi aralık da olur)
#   sh replay.sh <oturum-id> [2,5]    belirli bir oturum (id'nin başı yeter)
#   sh replay.sh <events.jsonl> [2,5] belirli bir log dosyası
#   sh replay.sh --oturumlar          son 10 oturumu listeler
#   sh replay.sh ... --acma           sayfayı açmaz, yalnızca yolunu yazar
set -eu

BURASI=$(cd "$(dirname "$0")" && pwd)
KOK=$(cd "$BURASI/../.." && pwd)
SABLON="$KOK/copilot_player_template.html"
AYRISTIRICI="$KOK/copilot_log_ayristirici.js"
DIL_KLASORU="$KOK/locales"
DURUM="${COPILOT_HOME:-$HOME/.copilot}/session-state"
CIKTI_KLASORU="${COPILOT_HOME:-$HOME/.copilot}/oynatici"

hata() { echo "replay: $*" >&2; exit 1; }
[ -f "$SABLON" ] && [ -f "$AYRISTIRICI" ] && [ -d "$DIL_KLASORU" ] || hata "şablon, ayrıştırıcı ya da dil dosyaları bulunamadı ($KOK)"
[ -d "$DURUM" ] || hata "oturum klasörü yok: $DURUM"

# workspace.yaml'dan bir alan (yoksa boş)
alan() { [ -f "$1/workspace.yaml" ] && sed -n "s/^$2: *//p" "$1/workspace.yaml" | head -1 | sed 's/^"\(.*\)"$/\1/' || true; }

# Oturumlar, en son değişen başta: events.jsonl'ın kendi değişme zamanına göre
oturumlar() { ls -t "$DURUM"/*/events.jsonl 2>/dev/null || true; }

ACMA=0; LOG=""; PROMPTLAR=""
for a in "$@"; do
  case "$a" in
    --acma) ACMA=1 ;;
    --oturumlar)
      oturumlar | head -10 | while IFS= read -r f; do
        k=$(dirname "$f"); id=$(basename "$k")
        tarih=$(date -r "$f" "+%Y-%m-%d %H:%M" 2>/dev/null || echo "?")
        printf '%s  %s  %s\n' "$(printf %.8s "$id")" "$tarih" "$(alan "$k" name)"
      done
      exit 0 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)
      if printf '%s' "$a" | grep -Eq '^[0-9]+([,-][0-9]+)*$'; then PROMPTLAR="$a"
      elif [ -f "$a" ]; then LOG="$a"
      else
        LOG=$(ls -t "$DURUM"/"$a"*/events.jsonl 2>/dev/null | head -1 || true)
        [ -n "$LOG" ] || hata "oturum bulunamadı: $a (--oturumlar ile listeleyin)"
      fi ;;
  esac
done
[ -n "$LOG" ] || LOG=$(oturumlar | head -1)
[ -n "$LOG" ] || hata "hiç oturum logu yok: $DURUM"

if [ "$(basename "$LOG")" = events.jsonl ]; then ID=$(basename "$(dirname "$LOG")"); else ID=$(basename "$LOG" .jsonl); fi
mkdir -p "$CIKTI_KLASORU"
CIKTI="$CIKTI_KLASORU/$ID.html"

# JSON metni için kaçış: ters bölü ve tırnak
json_metin() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
AYARLAR="{\"home\": \"$(json_metin "$HOME")\""
[ -n "$PROMPTLAR" ] && AYARLAR="$AYARLAR, \"promptlar\": \"$PROMPTLAR\""
AD=$(alan "$(dirname "$LOG")" name)
[ -n "$AD" ] && AYARLAR="$AYARLAR, \"oturum\": \"$(json_metin "$AD")\""
AYARLAR="$AYARLAR}"

# Dil dosyaları (locales/<dil>.json), satır satır: {"tr": <tr.json>, "en": <en.json>} olarak gömülür
DILLER=""
for f in "$DIL_KLASORU"/*.json; do
  [ -f "$f" ] && DILLER="$DILLER$f
"
done
[ -n "$DILLER" ] || hata "dil dosyası yok: $DIL_KLASORU"

# İşaret satırlarını dosyalarla değiştir. JSON'da "<" yalnızca metin içinde geçebilir; onu \u003c yazmak
# değeri değiştirmez ama logdaki "</script>" ya da "<!--" sayfayı bozamaz.
GECICI="$CIKTI.$$"
O_AYR="$AYRISTIRICI" O_LOG="$LOG" O_AYAR="$AYARLAR" O_DILLER="$DILLER" awk '
  BEGIN { ayr = ENVIRON["O_AYR"]; lg = ENVIRON["O_LOG"]; ayar = ENVIRON["O_AYAR"]; kac = "\\u003c" }
  $0 == "//__AYRISTIRICI__" { while ((getline s < ayr) > 0) print s; close(ayr); next }
  $0 == "//__OLAYLAR__" { while ((getline s < lg) > 0) { gsub(/</, kac, s); print s }; close(lg); next }
  $0 == "//__AYARLAR__" { a = ayar; gsub(/</, kac, a); print a; next }
  $0 == "//__DILLER__" {
    n = split(ENVIRON["O_DILLER"], f, "\n"); printf "{"; k = 0
    for (i = 1; i <= n; i++) {
      if (f[i] == "") continue
      ad = f[i]; sub(/.*\//, "", ad); sub(/\.json$/, "", ad)
      printf "%s\"%s\": ", (k++ ? ", " : ""), ad
      while ((getline s < f[i]) > 0) { gsub(/</, kac, s); print s }
      close(f[i])
    }
    print "}"; next
  }
  { print }
' "$SABLON" > "$GECICI"
mv "$GECICI" "$CIKTI"

echo "$CIKTI"
if [ "$ACMA" = 0 ]; then
  if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then open "$CIKTI"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$CIKTI" >/dev/null 2>&1 &
  else echo "Tarayıcıda açın: file://$CIKTI"
  fi
fi
