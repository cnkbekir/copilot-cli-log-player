"""Copilot CLI oturum logu (events.jsonl) için ortak yardımcılar."""
import json
import os
import re

HOME = os.path.expanduser("~")


def temizle(text):
    """Ev dizinini ~ ile değiştir, satır sonlarını sadeleştir."""
    if not isinstance(text, str):
        text = json.dumps(text, ensure_ascii=False)
    text = text.replace(HOME, "~")
    text = re.sub(r"/var/folders/[^\s\"]+", "<geçici dosya>", text)
    return text


def kisalt(text, limit):
    """Metnin ilk anlamlı satırını alıp limit karaktere kısaltır."""
    text = temizle(text).strip()
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    first = lines[0] if lines else ""
    first = re.sub(r"\*\*(.+?)\*\*", r"\1", first)  # markdown kalın
    extra = f" (+{len(lines) - 1} satır)" if len(lines) > 1 else ""
    if len(first) > limit:
        first = first[: limit - 1].rstrip() + "…"
    return first + extra


def sayi(n):
    return f"{n:,}".replace(",", ".")


def oku(path):
    events = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
    return events


def promptlara_bol(events):
    """Her kullanıcı user.message'ı bir prompt başlatır. Prompt'u tetikleyen hook'lar
    (userPromptSubmitted vb.) user.message'tan önce geldiği için, önceki
    agentStop/sessionEnd sonrasındaki olaylar bir sonraki prompt'a aittir.

    Alt agent'lar: alt agent'a ait her olayın üst düzeyinde ``agentId`` vardır. Bu olaylar
    (alt agent'ın kendi görevi olan user.message dahil) yeni prompt açmaz; alt agent'ı başlatan
    prompt'a eklenir, ana agent'ın turu kapandıktan sonra gelseler bile. Arka planda çalışan bir
    alt agent bitince CLI ana agent'a ``system.notification`` gönderir ve kullanıcı bir şey
    yazmadan yeni bir tur açar; bu bildirim, alt agent'ı başlatan prompt'u yeniden açar."""
    prompts, current, pending = [], None, []
    sahip = {}  # agentId → subagent'ı başlatan prompt
    for e in events:
        t = e.get("type")
        aid = e.get("agentId")
        if aid:
            if t == "subagent.started" and current is not None:
                sahip[aid] = current
            hedef = sahip.get(aid) or current or (prompts[-1] if prompts else None)
            if hedef is None:
                pending.append(e)
            else:
                hedef["events"].append(e)
            continue
        if t == "user.message":
            current = {"user": e, "events": pending + [e]}
            prompts.append(current)
            pending = []
            continue
        if t == "system.notification":
            sid = ((e.get("data") or {}).get("kind") or {}).get("agentId")
            if sid in sahip:
                current = sahip[sid]
                current["events"].extend(pending)
                pending = []
        if current is None:
            pending.append(e)
            continue
        current["events"].append(e)
        if t == "hook.end" and e["data"].get("hookType") == "agentStop":
            current = None
    return prompts


TR = {
    "tools": "Tool kullanım kuralları",
    "code_change_instructions": "Kod değiştirme kuralları",
    "environment_limitations": "Ortam kısıtları",
    "file_folder_and_symbol_links": "Link biçimi kuralları",
    "editing_constraints": "Düzenleme kısıtları",
    "autonomy_and_persistence": "Özerklik kuralları",
    "prohibited_actions": "Yasak eylemler",
    "GitHub Copilot Instructions": "copilot-instructions.md",
}


KONUM = {"project": "proje", "user": "kullanıcı", "plugin": "plugin", "sdk": "sdk"}


def skill_gruplari(blok):
    """`<available_skills>` bloğunu skill'lerin `<location>` etiketine göre böler: [(ad, karakter), ...].
    Konum yazmayan eski loglarda tek satır döner. Skill'ler dışındaki metin boşluksa en büyük gruba
    eklenir, değilse ayrı satır olur; toplam her zaman bloğun uzunluğudur."""
    skiller = re.findall(r"<skill>.*?</skill>", blok, re.S)
    if not skiller or not any("<location>" in x for x in skiller):
        return [(f"Skill listesi ({len(skiller)} skill: ad + açıklama)", len(blok))]
    gruplar = {}
    for x in skiller:
        m = re.search(r"<location>\s*(.*?)\s*</location>", x, re.S)
        k = m.group(1) if m else ""
        n, c = gruplar.get(k, (0, 0))
        gruplar[k] = (n + 1, c + len(x))
    kalan = len(blok) - sum(c for _, c in gruplar.values())
    diger = re.sub(r"<skill>.*?</skill>|</?available_skills>", "", blok, flags=re.S)
    if diger.strip():
        ek = [("Skill listesi: diğer metin", kalan)]
    else:
        ek = []
        buyuk = max(gruplar, key=lambda k: gruplar[k][1])
        gruplar[buyuk] = (gruplar[buyuk][0], gruplar[buyuk][1] + kalan)
    return [(f"Skill listesi: {KONUM.get(k, k) or 'konumu yok'} ({n} skill)", c) for k, (n, c) in gruplar.items()] + ek


def sistem_bolumleri(content):
    """Sistem prompt'unu üst düzey XML bölümlerine ayırır (iç içe olanları saymadan)."""
    parts, pos = [], 0
    for m in re.finditer(r"^<([a-zA-Z_]+)(?:\s[^>]*)?>", content, re.M):
        if m.start() < pos:
            continue
        tag = m.group(1)
        end = content.find(f"</{tag}>", m.end())
        if end < 0:
            continue
        end += len(tag) + 3
        body = content[m.end():end]
        name = tag
        if tag == "custom_instruction":
            first = body.strip().splitlines()[0].strip("# ").strip() if body.strip() else tag
            name = first
        size = end - m.start()
        sk = re.search(r"<available_skills>.*?</available_skills>", body, re.S)
        if sk:
            parts.extend(skill_gruplari(sk.group(0)))
            size -= len(sk.group(0))
        parts.append((TR.get(name, name), size))
        pos = end
    covered = sum(c for _, c in parts)
    if len(content) - covered > 0:
        parts.append(("diğer metin", len(content) - covered))
    return parts
