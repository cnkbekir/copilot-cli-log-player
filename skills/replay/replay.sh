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
#   sh replay.sh ... --no-redact      keeps likely secrets (keys, tokens); by default they become [REDACTED]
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

NO_OPEN=0; REDACT=1; LOG=""; PROMPTS=""
for a in "$@"; do
  case "$a" in
    --no-open|--acma) NO_OPEN=1 ;;
    --no-redact) REDACT=0 ;;
    --sessions|--oturumlar)
      sessions | head -10 | while IFS= read -r f; do
        d=$(dirname "$f"); id=$(basename "$d")
        date=$(date -r "$f" "+%Y-%m-%d %H:%M" 2>/dev/null || echo "?")
        printf '%s  %s  %s\n' "$(printf %.8s "$id")" "$date" "$(field "$d" name)"
      done
      exit 0 ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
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
[ "$REDACT" = 0 ] && SETTINGS="$SETTINGS, \"redact\": false"
# Which client ran the harness (Copilot CLI, VS Code...) is written only in workspace.yaml
CLIENT=$(field "$(dirname "$LOG")" client_name)
[ -n "$CLIENT" ] && SETTINGS="$SETTINGS, \"client\": \"$(json_text "$CLIENT")\""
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
#
# Likely secrets (keys, tokens, private keys, passwords in URLs) in the log are written as [REDACTED] before embedding.
# The table is the same as SECRETS in copilot_log_parser.js and in replay.ps1: pattern, shortest and longest match
# (0 = no limit), text kept before and after. No counted repetition: not every awk has it.
TMP="$OUT.$$"
O_PARSER="$PARSER" O_LOG="$LOG" O_SETTINGS="$SETTINGS" O_LANGS="$LANGS" O_REDACT="$REDACT" awk '
  function mask(s, re, min, max, pre, post,    out, m) {
    out = ""
    while (match(s, re)) {
      m = substr(s, RSTART, RLENGTH)
      if ((min && RLENGTH < min) || (max && RLENGTH > max)) out = out substr(s, 1, RSTART - 1) m
      else out = out substr(s, 1, RSTART - 1) pre "[REDACTED]" post
      s = substr(s, RSTART + RLENGTH)
    }
    return out s
  }
  function redact(s) {
    s = mask(s, "-----BEGIN [A-Z ]*PRIVATE KEY-----[^\"]*-----END [A-Z ]*PRIVATE KEY-----", 0, 0, "", "")
    s = mask(s, "gh[pousr]_[A-Za-z0-9]+", 40, 0, "", "")
    s = mask(s, "github_pat_[A-Za-z0-9_]+", 40, 0, "", "")
    s = mask(s, "sk-(ant|proj|svcacct)-[A-Za-z0-9_-]+", 30, 0, "", "")
    s = mask(s, "sk-[A-Za-z0-9]+", 35, 0, "", "")
    s = mask(s, "(AKIA|ASIA)[0-9A-Z]+", 20, 20, "", "")
    s = mask(s, "AIza[0-9A-Za-z_-]+", 39, 39, "", "")
    s = mask(s, "xox[abprs]-[A-Za-z0-9-]+", 24, 0, "", "")
    s = mask(s, "eyJ[A-Za-z0-9_-]+[.]eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+", 40, 0, "", "")
    s = mask(s, "://[^/ :@\"\\\\]+:[^/ :@\"\\\\]+@", 0, 0, "://", "@")
    return s
  }
  BEGIN { parser = ENVIRON["O_PARSER"]; lg = ENVIRON["O_LOG"]; cfg = ENVIRON["O_SETTINGS"]; esc = "\\u003c"; hide = ENVIRON["O_REDACT"] != "0" }
  $0 == "//__PARSER__" { while ((getline s < parser) > 0) print s; close(parser); next }
  $0 == "//__EVENTS__" { while ((getline s < lg) > 0) { if (hide) s = redact(s); gsub(/</, esc, s); print s }; close(lg); next }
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
