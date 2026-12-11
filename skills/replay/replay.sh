#!/bin/sh
# Builds the player page from a Copilot session log and opens it in the browser (macOS, Linux).
# Needs neither Python nor Node: the script only joins files; the log is parsed in the browser.
#
# Usage:
#   sh replay.sh                      the latest session
#   sh replay.sh 2,5                  prompts 2 and 5 of the latest session (a range like 3-6 works too)
#   sh replay.sh <session-id> [2,5]   a given session (the start of the id is enough)
#   sh replay.sh <events.jsonl> [2,5] a given log file
#   sh replay.sh --sessions           lists the last 10 sessions
#   sh replay.sh ... --no-open        doesn't open the page, only prints its path
#
# The page is written to ~/.copilot/replay/<session-id>.html (version 0.3 and earlier wrote to
# ~/.copilot/oynatici/). The Turkish option names --oturumlar and --acma still work.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
TEMPLATE="$ROOT/copilot_player_template.html"
PARSER="$ROOT/copilot_log_parser.js"
LANG_DIR="$ROOT/locales"
STATE="${COPILOT_HOME:-$HOME/.copilot}/session-state"
OUT_DIR="${COPILOT_HOME:-$HOME/.copilot}/replay"

fail() { echo "replay: $*" >&2; exit 1; }
[ -f "$TEMPLATE" ] && [ -f "$PARSER" ] && [ -d "$LANG_DIR" ] || fail "template, parser or language files not found ($ROOT)"
[ -d "$STATE" ] || fail "no session folder: $STATE"

# A field from workspace.yaml (empty if missing)
field() { [ -f "$1/workspace.yaml" ] && sed -n "s/^$2: *//p" "$1/workspace.yaml" | head -1 | sed 's/^"\(.*\)"$/\1/' || true; }

# Sessions, most recently changed first: by the modification time of events.jsonl itself
sessions() { ls -t "$STATE"/*/events.jsonl 2>/dev/null || true; }

NO_OPEN=0; LOG=""; PROMPTS=""
for a in "$@"; do
  case "$a" in
    --no-open|--acma) NO_OPEN=1 ;;
    --sessions|--oturumlar)
      sessions | head -10 | while IFS= read -r f; do
        d=$(dirname "$f"); id=$(basename "$d")
        date=$(date -r "$f" "+%Y-%m-%d %H:%M" 2>/dev/null || echo "?")
        printf '%s  %s  %s\n' "$(printf %.8s "$id")" "$date" "$(field "$d" name)"
      done
      exit 0 ;;
    -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)
      if printf '%s' "$a" | grep -Eq '^[0-9]+([,-][0-9]+)*$'; then PROMPTS="$a"
      elif [ -f "$a" ]; then LOG="$a"
      else
        LOG=$(ls -t "$STATE"/"$a"*/events.jsonl 2>/dev/null | head -1 || true)
        [ -n "$LOG" ] || fail "session not found: $a (list them with --sessions)"
      fi ;;
  esac
done
[ -n "$LOG" ] || LOG=$(sessions | head -1)
[ -n "$LOG" ] || fail "no session logs at all: $STATE"

if [ "$(basename "$LOG")" = events.jsonl ]; then ID=$(basename "$(dirname "$LOG")"); else ID=$(basename "$LOG" .jsonl); fi
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/$ID.html"

# Escaping for a JSON string: backslash and quote
json_text() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
SETTINGS="{\"home\": \"$(json_text "$HOME")\""
[ -n "$PROMPTS" ] && SETTINGS="$SETTINGS, \"prompts\": \"$PROMPTS\""
NAME=$(field "$(dirname "$LOG")" name)
[ -n "$NAME" ] && SETTINGS="$SETTINGS, \"session\": \"$(json_text "$NAME")\""
SETTINGS="$SETTINGS}"

# Language files (locales/<lang>.json), one per line: embedded as {"en": <en.json>, "tr": <tr.json>}
LANGS=""
for f in "$LANG_DIR"/*.json; do
  [ -f "$f" ] && LANGS="$LANGS$f
"
done
[ -n "$LANGS" ] || fail "no language files: $LANG_DIR"

# Replace the marker lines with the files. In JSON "<" can only occur inside a string; writing it as \u003c
# doesn't change the value, but a "</script>" or "<!--" in the log can't break the page.
TMP="$OUT.$$"
O_PARSER="$PARSER" O_LOG="$LOG" O_SETTINGS="$SETTINGS" O_LANGS="$LANGS" awk '
  BEGIN { parser = ENVIRON["O_PARSER"]; lg = ENVIRON["O_LOG"]; cfg = ENVIRON["O_SETTINGS"]; esc = "\\u003c" }
  $0 == "//__PARSER__" { while ((getline s < parser) > 0) print s; close(parser); next }
  $0 == "//__EVENTS__" { while ((getline s < lg) > 0) { gsub(/</, esc, s); print s }; close(lg); next }
  $0 == "//__SETTINGS__" { a = cfg; gsub(/</, esc, a); print a; next }
  $0 == "//__LANGS__" {
    n = split(ENVIRON["O_LANGS"], f, "\n"); printf "{"; k = 0
    for (i = 1; i <= n; i++) {
      if (f[i] == "") continue
      name = f[i]; sub(/.*\//, "", name); sub(/\.json$/, "", name)
      printf "%s\"%s\": ", (k++ ? ", " : ""), name
      while ((getline s < f[i]) > 0) { gsub(/</, esc, s); print s }
      close(f[i])
    }
    print "}"; next
  }
  { print }
' "$TEMPLATE" > "$TMP"
mv "$TMP" "$OUT"

echo "$OUT"
if [ "$NO_OPEN" = 0 ]; then
  if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then open "$OUT"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$OUT" >/dev/null 2>&1 &
  else echo "Open in a browser: file://$OUT"
  fi
fi
