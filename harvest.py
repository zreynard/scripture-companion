"""Harvest every publisher catalog into data/catalog.jsonl.

Sources (publisher-issued only):
  ptw            Pray the Word RSS (Buzzsprout)                     -> devotional track
  platt_messages David Platt Messages RSS (Buzzsprout)              -> sermon track
  radical        radical.net message / podcast / series pages       -> sermon/overview (via sitemap or WP REST)
  secret_church  radical.net Secret Church event pages              -> overview track
  mclean         McLean Bible Church podcast (iTunes lookup)        -> sermon (mixed speakers; Platt kept)
  2819_podcast   2819 Church podcast (iTunes lookup)                -> PAM / guest
  youtube_*      2819 / PAM / Victory channels via yt-dlp           -> PAM / guest
Run:  python run.py harvest [--sources ptw,platt_messages,...]
"""
from __future__ import annotations
import glob, json, os, re, subprocess, sys, time, urllib.parse
from datetime import datetime, timezone
import xml.etree.ElementTree as ET

import config
from net import get, get_json, parse_rss, page_meta, strip_tags
from html import unescape as html_unescape
from classify import make_entry

DATA = os.path.join(os.path.dirname(__file__), "data")
CATALOG = os.path.join(DATA, "catalog.jsonl")
REPORT = os.path.join(DATA, "harvest_report.json")

def _log(msg): print(f"[harvest] {msg}", flush=True)

def _buzz_episode_url(item: dict) -> str:
    if item.get("link"):
        return item["link"]
    enc = item.get("enclosure", "")
    return re.sub(r"\.mp3(\?.*)?$", "", enc)

# ---------- Buzzsprout feeds ----------
def harvest_feed(key: str, feed_url: str, era: str = "platt") -> list[dict]:
    r = get(feed_url, timeout=60)
    if not r.ok:
        _log(f"{key}: feed fetch failed {r.status} {r.note}")
        return []
    items = parse_rss(r.text)
    out = []
    for it in items:
        url = _buzz_episode_url(it)
        if not url:
            continue
        alt = []
        # radical.net mirrors PTW episodes at /podcasts/pray-the-word/<slug>/ — recorded as alt, verified later
        if key == "ptw":
            slug = re.sub(r"^#?\d+\s*[–-]\s*", "", it["title"])
            slug = re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")
            alt.append(f"https://radical.net/podcasts/pray-the-word/{slug}/")
        e = make_entry(source=key, source_url=feed_url, url=url, title=it["title"],
                       description=it["description"], published=it["pubdate"],
                       duration=it["duration"], author=it["author"], era=era, alt_urls=alt)
        e["audio_override"] = it.get("enclosure") or None
        out.append(e)
    _log(f"{key}: {len(out)} items")
    return out

# ---------- Fearless Church (Spring Hill, TN): praise.global feed; the preacher and the passage are named in each description ----------
def harvest_fearless() -> list[dict]:
    r = get(config.FEARLESS_FEED, timeout=60)
    if not r.ok:
        _log(f"fearless: feed fetch failed {r.status} {r.note}")
        return []
    from refs import parse_refs, merge_refs, refs_to_text
    out = []
    for it in parse_rss(r.text):
        url = it.get("link") or it.get("enclosure")
        if not url or not it.get("enclosure"):
            continue
        desc = it["description"] or ""
        who = re.search(r"\bPastor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)", desc)
        refs = parse_refs(re.sub(r"\b(?:chapters?)\s+(\d+)", r"\1", desc))
        first = refs_to_text(merge_refs(refs[:1])) if refs else ""   # the passage the sermon walks through is named first
        e = make_entry(source="fearless", source_url=config.FEARLESS_FEED, url=url, title=it["title"], description="",
                       published=it["pubdate"], duration=it["duration"], author="Fearless Church", era="fearless", extra_ref_text=first)
        e["description"] = desc
        e["speaker"], e["speaker_evidence"] = ("fearless:" + who.group(1), "description-names-pastor") if who else ("fearless:Fearless Church", "church-feed")
        e["audio_override"] = it["enclosure"]
        out.append(e)
    _log(f"fearless: {len(out)} sermons")
    return out

# ---------- Kennon Vaughan (Harvest Church, Memphis): the church's Sunday podcast. Several preachers; his are kept: the
# ones that name him, and unnamed ones his voice identifies (tools/voice_id.py -> data/vaughan_voice.json, checked by
# hand). Each description opens with the series and the passage ("Exodus - The God Who Rescues Exodus 15 Harvest is
# a ..."). Hand-checked passages and decisions: data/vaughan_refs.json. ----------
VAUGHAN_NOT_SERMON = re.compile(r"prayer (and|&) praise|starting the conversation|scotus|^kennon vaughan - \d+ ?am\b|christmas eve service|family weekend", re.I)

def _vaughan_title(t: str) -> str:
    t = re.sub(r"\s*[-–]?\s*\(?\s*(?:Dr\.?\s*)?Kenn?on V[ua]+ghan\s*\)?\s*[-–]?\s*", " ", t)
    t = re.sub(r"^(Acts [\d:\-–]+)\s*[-–]?\s*The Book of Acts\s*$", r"\1", t)   # "Acts 13:4-13 The Book of Acts" (the series, kept apart)
    t = re.sub(r"\s+(Respectable Sins)\s*$", "", t)
    return re.sub(r"\s{2,}", " ", t).strip(" -–|")

# series the newer titles carry, or that the older descriptions name inconsistently: (pattern on title/series/date, name)
VAUGHAN_SERIES = [(r"^I Am Part \d", "I Am"), (r"Respectable Sins", "Respectable Sins"), (r"^Family Matters", "Family Matters"),
                  (r"Fruit-Filled Year|^John 15:1-11\b.*2026", "A Fruit-Filled Year"), (r"^(Intro to The Book of Acts|Acts \d).*(2025|2026)", "The Book of Acts"),
                  (r"^Ruth \d.*2024", "Ruth"), (r"^2 Timothy .*2017|^Entrusted", "Entrusted: 2 Timothy"), (r"^Exodus - The God", "Exodus: The God Who Rescues"),
                  (r"^Ecclesiastes - ", "Ecclesiastes: The Search for Meaning"), (r"^The Local Church", "The Local Church: A Gospel-Driven Community"),
                  (r"^Jonah", "Jonah"), (r"^Seven Letters? to", "Seven Letters to Seven Churches"), (r"^Investigating Jesus", "Investigating Jesus: The Passion in Luke"),
                  (r"^Assurance", "Assurance: Knowing That You Know"), (r"^Sanctified", "Sanctified: Romans 6–8"), (r"^The Gospel of John", "The Gospel of John"),
                  (r"^Harvest DNA", "Harvest DNA"), (r"^Stirred Afresh", "Stirred Afresh"), (r"^The Better Life", "The Better Life: Walking by the Spirit"),
                  (r"^Pursuing Biblical Community", "Pursuing Biblical Community"), (r"^Psalms - Selections", "Psalms: Selections from Israel's Hymnbook"),
                  # runs through a book, from the passages and years (the sermons identified by his voice carry no series)
                  (r"^John \d[^;]* (2018|2019|2020|2021)$", "The Gospel of John"), (r"^Titus \d[^;]* 2019$", "Titus"), (r"^1 Peter \d[^;]* 2021$", "1 Peter"),
                  (r"^Ephesians \d[^;]* (2021|2022)$", "Ephesians"), (r"^Judges \d[^;]* (2022|2023|2024)$", "Judges"), (r"^Genesis \d[^;]* 2023$", "Genesis: Abraham")]

def harvest_harvest_memphis() -> list[dict]:
    r = get(config.HARVEST_MEMPHIS_FEED, timeout=90)
    if not r.ok:
        _log(f"harvest_memphis: feed fetch failed {r.status} {r.note}")
        return []
    from refs import parse_refs, merge_refs, refs_to_text
    def load(name):
        p = os.path.join(DATA, name)
        return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
    voice = {k for k, v in (load("vaughan_voice.json").get("items") or {}).items() if v.get("verdict") == "Kennon"}   # "7 Oct 2018 | John 3:1-21"
    hand = load("vaughan_refs.json")   # {guid: {"keep": bool, "pass": "...", "title": "...", "series": "..."}}
    secs = lambda d: int(d) if (d or "").isdigit() else sum(int(v) * 60 ** i for i, v in enumerate(reversed([x for x in (d or "").split(":") if x.isdigit()])))
    out, seen = [], set()
    for it in parse_rss(r.text):
        enc, guid = html_unescape(it.get("enclosure") or ""), it.get("guid") or ""
        if not enc or not guid: continue
        t, a, desc = it["title"], it["author"] or "", it["description"] or ""
        h = hand.get(guid, {})
        named = bool(re.search(r"\bkennon\b|\bvuaghan\b", t + " " + a, re.I))
        vkey = re.sub(r"\s+", " ", it["pubdate"][5:16]).strip() + " | " + t[:70].strip()
        if h.get("keep") is False or not (named or vkey in voice or h.get("keep")): continue
        dur = secs(it["duration"])
        if VAUGHAN_NOT_SERMON.search(t) or (dur and dur < 1200): continue
        head = re.split(r"Harvest is a (?:non-denominational )?church", desc)[0]
        head = re.sub(r"https?://\S+|Agape Child.*", " ", head).strip()
        title = h.get("title") or _vaughan_title(t)
        key = (re.sub(r"[^a-z0-9]+", " ", title.lower()).strip(), it["pubdate"][:16])
        if key in seen: continue   # the same sermon posted twice the same day
        seen.add(key)
        body = re.sub(r"A Study Through \d? ?[A-Z][a-z]+", "", head)   # "Entrusted - A Study Through 2 Timothy 2 Timothy 1:3-7"
        refs = parse_refs(title) or parse_refs(re.sub(r"\b1 Cor\b", "1 Corinthians", re.sub(r"\bCol\b", "Colossians", body)))
        passage = h.get("pass") or (refs_to_text(merge_refs(refs)) if refs else "")
        series = h.get("series", "")
        if not series:   # the series the description or title names (seasonal tags such as "Advent 2018" are not series)
            first = parse_refs(head)
            s = head[:head.find(first[0].raw)].strip() if first and first[0].raw in head else ""
            yr = (re.search(r"\b(?:19|20)\d\d\b", it["pubdate"]) or [""])[0]
            series = next((name for pat, name in VAUGHAN_SERIES if re.search(pat, s) or re.search(pat, f"{t} {yr}") or re.search(pat, f"{passage} {yr}")), "")
            if not series and s and len(s) < 60 and not re.match(r"(Advent|Palm Sunday|Easter|Christmas|Stand Alone|Mother|Father|Family|Prayer|http)", s, re.I):
                series = re.sub(r"\s+-\s+", ": ", s)   # a series the description names, e.g. "Hidden"
        e = make_entry(source="harvest_memphis", source_url=config.HARVEST_MEMPHIS_FEED, url=config.HARVEST_MEMPHIS_FEED + "#" + guid,
                       title=title, description="", published=it["pubdate"], duration=str(dur or ""), author="Kennon Vaughan",
                       era="vaughan", series=series, extra_ref_text=passage)
        e["description"] = desc[:4000]
        e["speaker"], e["speaker_evidence"] = "Vaughan", ("feed-names-him" if named else ("hand-checked" if h.get("keep") else "voice-print"))
        e["audio_override"] = enc
        out.append(e)
    _log(f"harvest_memphis: {len(out)} sermons by Kennon Vaughan")
    return out

# ---------- Tommy Bailey (The Village Chapel, Nashville): the church's Sunday Sermons podcast. Several preachers; his are
# kept: the ones whose author or "Teacher:" line names him, and the 2024-26 ones that name nobody there but say "Join
# Pastor Tommy", and the unnamed ones his voice identifies (tools/voice_id.py village -> data/tommy_voice.json). Only
# sermons whose main passage (the first one the listing names) is in the New Testament. In the Library only
# (config.LIBRARY_ONLY): never on the road. Decisions by hand: data/tommy_refs.json. ----------
TOMMY_SERIES_BITS = re.compile(r"^(?:The Gospel According to \w+|The Minor Prophets|The Dawn of Redeeming Grace|The Joy of Every Longing Heart|"
                               r"The Word of God for All of Life|Come, Thou Long Expected Jesus|The Village Chapel|Sermon|Week \d+|Part \d+)$", re.I)

def _tommy_bits(t: str) -> list[str]:
    t = re.sub(r"\s*\|\s*(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\s*$", "", t.strip())
    t = re.sub(r"^((?:[1-3] )?[A-Z][a-z]+ [\d:\-–;, ]+) Sermon:\s*", r"\1 | ", t)
    t = re.sub(r"(?<=[?!]) +(?=The Gospel According to |The Minor Prophets\b)", " | ", re.sub(r":\s+(?=The Gospel According to |The Minor Prophets\b)", " | ", t))   # "Missing The Point: The Gospel According to Luke - ..."   # "Acts 5:1-11 Sermon: Taking Seriously ..."
    return [b.strip() for b in re.split(r"\s+\|\s*|\|\s+|\s+[-–]\s+|:\s+(?=(?:[1-3] )?[A-Z][a-z]+ \d)", t) if b.strip()]

def _tommy_title(t: str, passage: str) -> str:
    from refs import parse_refs
    bits = [b for b in _tommy_bits(t) if not TOMMY_SERIES_BITS.match(b)]
    words = [b for b in bits if not (parse_refs(b) and re.fullmatch(r"[\w\s:;,&\-–.]+", b) and re.match(r"(?:[1-3] )?[A-Z][a-z]+(?: of [A-Z][a-z]+)? \d", b))]
    words = [re.sub(r",? Week \d+$", "", re.sub(r"^(?:[1-3] )?[A-Z][a-z]+ [\d:\-–;, ]+,? Week \d+$", "", b)).strip() for b in words]
    words = [w for w in words if w]
    return words[0] if words else (passage or t)

def harvest_village_chapel() -> list[dict]:
    r = get(config.VILLAGE_CHAPEL_FEED, timeout=90)
    if not r.ok:
        _log(f"village_chapel: feed fetch failed {r.status} {r.note}")
        return []
    from refs import parse_refs, merge_refs, refs_to_text
    from canon import BOOKS
    nt = {b[0] for b in BOOKS if b[3] == "NT"}
    p = os.path.join(DATA, "tommy_refs.json")
    hand = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}   # {guid: {"keep": bool, "pass": "...", "title": "..."}}
    p = os.path.join(DATA, "tommy_voice.json")   # {enclosure url: {"verdict": "Tommy" | "unsure" | another preacher}}
    voice = {u for u, v in ((json.load(open(p, encoding="utf-8")).get("items") or {}) if os.path.exists(p) else {}).items() if v.get("verdict") == "Tommy"}
    secs = lambda d: int(d) if (d or "").isdigit() else sum(int(v) * 60 ** i for i, v in enumerate(reversed([x for x in (d or "").split(":") if x.isdigit()])))
    out, seen, why = [], set(), {}
    for it in parse_rss(r.text):
        enc, guid = html_unescape(it.get("enclosure") or ""), it.get("guid") or ""
        if not enc or not guid: continue
        t, a, desc = it["title"], it["author"] or "", re.sub(r"\s+", " ", it["description"] or "")
        h = hand.get(guid, {})
        teacher = (re.search(r"Teacher:\s*(?:Pastor\s+)?([A-Z][\w.]*(?: [A-Z][\w.]*)?)", desc) or [None, ""])[1]
        named = ("tommy bailey" in a.lower() or teacher == "Tommy Bailey"
                 or (not teacher and re.fullmatch(r"(?:The Village Chapel.*)?", a) and re.search(r"\bPastor Tommy\b", desc)
                     and not re.search(r"\bPastor (?:Jim|Matt|Tom|Ryan|Scotty)\b|Kim Thomas", desc)))
        heard = not teacher and re.fullmatch(r"(?:The Village Chapel.*)?", a) and not re.search(r"\bPastor [A-Z]", desc) and enc in voice
        if h.get("keep") is False or not (named or heard or h.get("keep")):
            why["other preacher"] = why.get("other preacher", 0) + 1; continue
        dur = secs(it["duration"])
        if dur and dur < 1200: why["short"] = why.get("short", 0) + 1; continue
        # the main passage: the first one the title names, else the first one the description names
        cand = [b for b in _tommy_bits(t) if not TOMMY_SERIES_BITS.match(b)]
        refs = next((x for x in (parse_refs(b) for b in cand) if x and not any(r.whole_book for r in x)), []) if not h.get("pass") else parse_refs(h["pass"])
        if not refs:
            head = re.split(r"Teacher:|Support the show|Join (?:us|Pastor)", desc)[0]
            refs = [x for x in parse_refs(re.sub(r"The Gospel According to \w+", " ", head)) if not x.whole_book][:1]
        if not refs: why["no passage"] = why.get("no passage", 0) + 1; _log(f"village_chapel: no passage: {t}"); continue
        if refs[0].book not in nt: why["Old Testament"] = why.get("Old Testament", 0) + 1; continue
        passage = refs_to_text(merge_refs([x for x in refs if x.book in nt]))
        title = h.get("title") or _tommy_title(t, passage)
        key = (re.sub(r"[^a-z0-9]+", " ", title.lower()).strip(), it["pubdate"][:16])
        if key in seen: continue
        seen.add(key)
        e = make_entry(source="village_chapel", source_url=config.VILLAGE_CHAPEL_FEED, url=config.VILLAGE_CHAPEL_FEED + "#" + guid,
                       title=title, description="", published=it["pubdate"], duration=str(dur or ""), author="Tommy Bailey",
                       era="tommy", extra_ref_text=passage)
        if e["refs_text"] != passage:   # the cleaned title named a passage of its own ("Colossians 3"): the listing's main passage wins
            m = merge_refs(parse_refs(passage))
            e["refs"] = {b: {"chapters": sorted(d["chapters"]), "verse_level": d["verse_level"], "whole_book": d["whole_book"], "raw": d["raw"]} for b, d in m.items()}
            e["refs_text"], e["ref_how"] = passage, "stated"
        e["description"] = desc[:4000]
        e["speaker"], e["speaker_evidence"] = "Tommy", ("feed-names-him" if named else "hand-checked" if h.get("keep") else "voice-print")
        e["track"] = "sermon"
        e["audio_override"] = enc
        out.append(e)
    _log(f"village_chapel: {len(out)} New Testament sermons by Tommy Bailey; left out: {why}")
    return out

# ---------- Stephen Davey's full sermons (Wisdom International's archive; lists in data/davey_archive/, audio found by
# tools/davey_resolve.py on Wisdom's media server) ----------
def harvest_davey_archive() -> list[dict]:
    from datetime import datetime
    out = []
    for f in sorted(glob.glob(os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "davey_archive", "*.json"))):
        d = json.load(open(f, encoding="utf-8"))
        for x in d["sermons"]:
            if not x.get("mp3"): continue
            try: pub = datetime.strptime(x["date"], "%B %d, %Y").strftime("%a, %d %b %Y 12:00:00 +0000")
            except ValueError: pub = ""
            tp = x.get("title_passage", "")
            nm = re.sub(r"\s+", " ", re.sub(r"[\ue000-\uf8ff]", " ", x["name"] or x["title"])).strip()
            title = f"{nm} ({tp})" if tp and re.search(r"\d", tp) else nm
            e = make_entry(source="davey_archive", source_url="https://www.wisdomonline.org/teaching-series", url=x["mp3"], title=title,
                           description=f'{d["series"]}. Scripture: {x.get("ref", "")}', published=pub, duration="", author="Stephen Davey", era="davey",
                           series=d["series"], extra_ref_text=(tp if re.search(r"\d", tp) else "") or x.get("ref", ""))
            e["audio_override"] = x["mp3"]
            out.append(e)
    _log(f"davey_archive: {len(out)} sermons with audio")
    return out

# ---------- David Platt at the Church at Brook Hills, 2006-2016: a public archive.org collection of the church's sermon
# audio (one file a Sunday, named date-title-preacher). Passages come from the Brook Hills pages the Internet Archive kept
# (data/brookhills_archive.json, matched by date) or, for the rest, from what he announces (tools/spoken_refs.py) ----------
BH_IA = "the-church-at-brook-hills-birmingham-194426"

def harvest_brookhills_ia() -> list[dict]:
    from datetime import datetime
    r = get(f"https://archive.org/metadata/{BH_IA}", timeout=120)
    if not r.ok:
        _log(f"brookhills_ia: metadata fetch failed {r.status} {r.note}"); return []
    meta = {}
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "brookhills_archive.json")
    for s in (json.load(open(p)) if os.path.exists(p) else []):
        m = re.match(r"(\d{2})(\d{2})(\d{2})", s.get("file", ""))   # 161204_11AM.mp3 = 4 December 2016
        if m and s.get("verses"): meta.setdefault(f"20{m.group(1)}-{m.group(2)}-{m.group(3)}", s)
    out, files = [], json.loads(r.text).get("files", [])
    # the other preachers the files name: a file shared with one ("...-Jim-Shaddix-David-Platt-") is not Platt's sermon
    others = {m.group(1).replace("-", " ") for f in files for m in [re.search(r"-([A-Z][a-z]+-[A-Z][a-z]+)-\d+\.mp3$", f.get("name", ""))]
              if m and m.group(1) != "David-Platt"}
    for f in files:
        m = re.match(r"^(\d{4}-\d{2}-\d{2})-(.+?)-David-Platt-\d+\.mp3$", f.get("name", ""))
        if not m: continue
        day, words = m.group(1), m.group(2).replace("-", " ")
        if any(words.endswith(" " + o) for o in others): continue
        # Secret Church nights: the app has every one from its own feed, split into its own sessions
        if re.search(r"secret church|^SC\d|\bsession\s*\d|\bhour \d", words, re.I): continue
        title = re.sub(r"\bPt\.? ?(\d)", r"Part \1", words).strip()
        try: pub = datetime.strptime(day, "%Y-%m-%d").strftime("%a, %d %b %Y 11:00:00 -0600")
        except ValueError: pub = ""
        url = f"https://archive.org/download/{BH_IA}/{urllib.parse.quote(f['name'])}"
        known = meta.get(day)
        refs = "; ".join(v.strip().rstrip(":") for v in (known or {}).get("verses", []) if v.strip())
        e = make_entry(source="brookhills_ia", source_url=f"https://archive.org/details/{BH_IA}", url=url, title=title,
                       description=f"The Church at Brook Hills, Birmingham. David Platt, {day}." + (f" {known.get('series')}." if known and known.get("series") else ""),
                       published=pub, duration=str(int(float(f.get("length") or 0))) if f.get("length") else "", author="David Platt",
                       era="platt", channel_default="Platt", series=(known or {}).get("series", ""), extra_ref_text=refs)
        e["audio_override"] = url
        out.append(e)
    _log(f"brookhills_ia: {len(out)} David Platt sermons")
    return out

def _ia_key(t):
    t = re.sub(r"\([^)]*\)", " ", (t or "").lower()).replace("’", "").replace("'", "")
    t = re.sub(r"\bpt\b\.?", "part", re.sub(r"[^a-z0-9]+", " ", t))
    t = re.sub(r"\s+dr$", "", t.strip())                          # "...New Covenant Dr" (the file name's preacher title)
    return " ".join(w for w in t.split() if w not in ("the", "a", "an", "of"))


def _ia_twins(existing: dict) -> list[str]:
    """Brook Hills archive files that are a sermon the app already has from another source: same title once
    punctuation is set aside (or one letter off: "Generostity"), same part numbers. Kept as that entry's alternative
    audio, not as a second copy."""
    import difflib
    others = {}
    for x in existing.values():
        if x.get("speaker") == "Platt" and x.get("source") != "brookhills_ia":
            others.setdefault(_ia_key(x.get("title")), x)
    gone = []
    for url, x in list(existing.items()):
        if x.get("source") != "brookhills_ia": continue
        k = _ia_key(x["title"]); twin = others.get(k)
        ch = re.match(r"chapter (\d+) ", k)   # The Chronicle of Redemption: "Chapter 1 Believing God" = "Chapter 1: Believing in God"
        if not twin and ch: twin = next((o for kk, o in others.items() if kk.startswith(f"chapter {ch.group(1)} ")), None)
        if not twin and len(k) >= 15:
            def typo(o):   # one misspelt word, same beginning and ending ("Generostity", "Dissconect"; not "Womanhood"/"Manhood")
                a, b = k.split(), o.split()
                d = [(x, y) for x, y in zip(a, b) if x != y]
                return len(a) == len(b) and len(d) == 1 and min(map(len, d[0])) >= 5 and d[0][0][:2] == d[0][1][:2] \
                    and d[0][0][-2:] == d[0][1][-2:] and difflib.SequenceMatcher(None, *d[0]).ratio() >= 0.8
            near = [o for o in difflib.get_close_matches(k, others, 3, 0.9) if typo(o)]
            twin = others[near[0]] if near else None
        if not twin: continue
        if url not in twin.setdefault("alt_urls", []): twin["alt_urls"].append(url)
        if x.get("refs") and not twin.get("refs"):   # the passage heard in this recording places the same sermon
            twin["refs"], twin["refs_text"], twin["ref_how"] = x["refs"], x.get("refs_text", ""), x.get("ref_how", "spoken")
        del existing[url]; gone.append(url)
    return gone

# ---------- Skip Heitzig feeds (Subsplash audio; the episode's mp3 address is its link) ----------
def harvest_skip(key: str, feed_url: str) -> list[dict]:
    r = get(feed_url, timeout=60)
    if not r.ok:
        _log(f"{key}: feed fetch failed {r.status} {r.note}")
        return []
    out = []
    for it in parse_rss(r.text):
        url = it.get("enclosure") or it.get("link")
        if not url:
            continue
        e = make_entry(source=key, source_url=feed_url, url=url, title=it["title"], description=it["description"],
                       published=it["pubdate"], duration=it["duration"], author=it["author"], era="skip")
        e["audio_override"] = it.get("enclosure") or None
        out.append(e)
    _log(f"{key}: {len(out)} items")
    return out

# ---------- Skip Heitzig's teaching archive (the open data feed behind connectwithskip.com/teachings) ----------
SKIP_API = "https://apps.calvary-abq.apps.blackpulp.com/api/sermons?top=100&page="

def harvest_skip_archive() -> list[dict]:
    """Every message in Calvary Church's archive, with its stated passage and full mp3. Skip's own messages, plus
    other speakers only inside a series Skip also preached (so a series stays unbroken)."""
    rows, page = [], 1
    while page <= 100:
        data, r = get_json(SKIP_API + str(page))
        if not data or not data.get("data"):
            if not data: _log(f"skip_archive: page {page} failed {r.status} {r.note}")
            break
        rows += data["data"]
        if not (data.get("meta") or {}).get("links", {}).get("next"):
            break
        page += 1
    skip_series = {x.get("Series_ID") for x in rows if (x.get("Speaker") or {}).get("Display_Name") == "Skip Heitzig"}
    out = []
    for x in rows:
        who = (x.get("Speaker") or {}).get("Display_Name") or ""
        if who != "Skip Heitzig" and x.get("Series_ID") not in skip_series:
            continue
        links = x.get("Links") or []
        def mp3(u):  # older entries wrap the file in a web player: ".../Player.php?media_url=<mp3>"
            u = str(u or "")
            m = re.search(r"[?&]media_url=([^&]+)", u)
            u = urllib.parse.unquote(m.group(1)) if m else u
            return u if re.search(r"\.mp3(\?|$)", u, re.I) else None
        cands = [l for l in links if l.get("Link_Type") == "English Audio"] + [l for l in links if l.get("Link_Type") == "English"] \
            + [l for l in links if l.get("Media_Type") in ("audio", "download") and "Spanish" not in str(l.get("Link_Type"))]
        audio = next((mp3(l.get("Link_URL")) for l in cands if mp3(l.get("Link_URL"))), None)
        if not audio:
            continue
        title = (x.get("Title") or "").strip()
        if x.get("Subtitle"): title += f" ({x['Subtitle'].strip()})"
        e = make_entry(source="skip_archive", source_url=SKIP_API + "1", url=audio, title=title,
                       description=strip_tags(x.get("Description") or ""), published=(x.get("Sermon_Date") or "")[:10],
                       duration="", author=who, era="skip", series=str(x.get("Series_ID") or ""),
                       extra_ref_text=x.get("Scripture_Links") or "")
        e["audio_override"] = audio
        out.append(e)
    _log(f"skip_archive: {len(rows)} messages in the archive, {len(out)} kept")
    return out

# ---------- iTunes-resolved podcasts ----------
def itunes_feed_url(term: str, must_match: str) -> tuple[str, str] | None:
    data, r = get_json(config.ITUNES_SEARCH + urllib.parse.quote(term))
    if not data:
        _log(f"itunes search failed for {term!r}: {r.status} {r.note}")
        return None
    for res in data.get("results", []):
        name = res.get("collectionName", "")
        if re.search(must_match, name, re.I) and res.get("feedUrl"):
            return res["feedUrl"], name
    return None

def harvest_itunes_podcast(key: str, term: str, must_match: str, era: str, channel_default=None) -> list[dict]:
    found = itunes_feed_url(term, must_match)
    if not found:
        _log(f"{key}: no podcast found in iTunes for {term!r}")
        return []
    feed_url, name = found
    r = get(feed_url, timeout=60)
    if not r.ok:
        _log(f"{key}: feed fetch failed {r.status}")
        return []
    out = []
    for it in parse_rss(r.text):
        url = it.get("link") or ""
        if not url and re.search(r"buzzsprout\.com/\d+/(episodes/)?\d+", it.get("enclosure", "")):
            url = re.sub(r"\.mp3(\?.*)?$", "", it["enclosure"])  # Buzzsprout: the episode page is the mp3 address minus .mp3
            if "/episodes/" not in url:
                url = re.sub(r"(buzzsprout\.com/\d+)/", r"\1/episodes/", url, count=1)
        url = url or it.get("enclosure")
        if not url:
            continue
        e = make_entry(source=key, source_url=feed_url, url=url, title=it["title"],
                       description=it["description"], published=it["pubdate"], duration=it["duration"],
                       author=it["author"], era=era, channel_default=channel_default, series=name)
        e["audio_override"] = it.get("enclosure") or None
        if key == "secret_church_podcast":
            secret_church_fixup(e)
        out.append(e)
    _log(f"{key} ({name}): {len(out)} items")
    return out

# ---------- Secret Church podcast: numbering + whole-book spans ----------
_GENRES = [  # fixed spans for genre words (CLAUDE_CODE_PROMPT.md Phase 2)
    (r"\bpentateuch\b|\bthe law\b", "Genesis", "Deuteronomy"),
    (r"historical books", "Joshua", "Esther"),
    (r"wisdom literature|poetry and wisdom|wisdom books", "Job", "Song of Solomon"),
    (r"major prophets", "Isaiah", "Daniel"),
    (r"minor prophets", "Hosea", "Malachi"),
    (r"\bthe prophets\b|\bprophets\b", "Isaiah", "Malachi"),
    (r"\bgospels\b", "Matthew", "John"),
    (r"letters of paul|paul'?s letters|pauline", "Romans", "Philemon"),
    (r"letters from others|general letters", "Hebrews", "Revelation"),
    (r"old testament", "Genesis", "Malachi"),
    (r"new testament", "Matthew", "Revelation"),
]
def _span(a, z):
    from canon import BOOKS
    names = [b[0] for b in BOOKS]
    return names[names.index(a):names.index(z) + 1]

def secret_church_fixup(e: dict) -> dict:
    """Sets sc_season/sc_episode from 'N.M – Title' and maps bare book lists / genre words to whole books.
    Only for titles that name no chapter numbers (no inference beyond the stated books)."""
    from canon import CHAPTERS
    from refs import _canon
    m = re.match(r"\s*(\d+)\.(\d+)\s*[\u2013\u2014-]\s*(.+)$", e["title"])
    if not m:
        return e
    e["sc_season"], e["sc_episode"], rest = int(m.group(1)), int(m.group(2)), m.group(3)
    e["track"] = "overview"; e["speaker"] = "Platt"; e["era"] = "platt"
    k = (e["sc_season"], e["sc_episode"])
    if k in config.SC_NO_PLACE:
        e["refs"], e["refs_text"], e["ref_how"] = {}, "", "curated"
        return e
    if k in config.SC_BOOKS:      # sessions whose descriptions name the books they teach
        bs = config.SC_BOOKS[k]
        e["refs"] = {b: {"chapters": list(range(1, CHAPTERS[b] + 1)), "verse_level": False, "whole_book": True, "raw": [b]} for b in bs}
        e["refs_text"] = f"{bs[0]}–{bs[-1]}"; e["ref_how"] = "curated"
        return e
    if k in config.SC_PASSAGES:   # sessions on one scene of the Gospels
        from refs import parse_refs, merge_refs, refs_to_text
        mr = merge_refs(parse_refs(config.SC_PASSAGES[k]))
        e["refs"] = {b: {"chapters": sorted(d["chapters"]), "verse_level": d["verse_level"], "whole_book": False, "raw": d["raw"]} for b, d in mr.items()}
        e["refs_text"] = refs_to_text(mr); e["ref_how"] = "curated"; e["track"] = "sermon"
        return e
    if e.get("refs"):
        return e
    books = []
    lst = re.sub(r"^(the )?(books? of )", "", rest, flags=re.I)
    lst = re.sub(r"\b([123])\s*(?:&|and)\s*([23])\s*(?:&|and)?\s*(3)?\s+([A-Z][a-z]+)",  # "1 & 2 Kings" -> "1 Kings, 2 Kings"
                 lambda m: ", ".join(f"{n} {m.group(4)}" for n in (m.group(1), m.group(2), m.group(3)) if n), lst)
    pieces = [p.strip() for p in re.split(r",\s*(?:and\s+)?|\s+and\s+|\s*&\s*", lst)]
    canon_pieces = [_canon(re.sub(r"^the\s+", "", p, flags=re.I)) for p in pieces if p]
    if canon_pieces and all(canon_pieces):
        books = canon_pieces
    elif not re.search(r"\d", rest):  # genre words only when no numbers are stated
        for pat, a, z in _GENRES:
            if re.search(pat, rest, re.I):
                books = _span(a, z); break
    if books:
        e["refs"] = {b: {"chapters": list(range(1, CHAPTERS[b] + 1)), "verse_level": False, "whole_book": True, "raw": [rest]} for b in books}
        e["refs_text"] = rest
    return e

# ---------- radical.net ----------
def _sitemap_urls(sitemap_url: str, depth=0) -> list[str]:
    r = get(sitemap_url, timeout=60)
    if not r.ok or "<" not in r.text:
        return []
    try:
        root = ET.fromstring(r.text.encode() if isinstance(r.text, str) else r.text)
    except ET.ParseError:
        return []
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text.strip() for e in root.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc") if e.text]
    if root.tag.endswith("sitemapindex") and depth < 2:
        urls = []
        for l in locs:
            if any(k in l for k in ("message", "podcast", "secret", "series", "video", "post")):
                urls += _sitemap_urls(l, depth + 1)
        return urls
    return locs

def radical_page_urls() -> list[str]:
    """All radical.net content URLs under the teaching prefixes, via sitemap (preferred) or WP REST."""
    urls: list[str] = []
    for sm in config.RADICAL_SITEMAP_CANDIDATES:
        urls = _sitemap_urls(sm)
        if urls:
            _log(f"radical sitemap {sm}: {len(urls)} urls")
            break
    if not urls:
        data, r = get_json(config.RADICAL_REST_TYPES)
        if data:
            for slug, t in data.items():
                base = t.get("rest_base")
                if not base or slug in ("attachment", "wp_block", "nav_menu_item"):
                    continue
                page = 1
                while True:
                    items, rr = get_json(f"{config.RADICAL_BASE}/wp-json/wp/v2/{base}?per_page=100&page={page}&_fields=link")
                    if not items:
                        break
                    urls += [i["link"] for i in items if "link" in i]
                    page += 1
                    time.sleep(config.REQUEST_SLEEP)
            _log(f"radical REST: {len(urls)} urls")
    keep = [u for u in urls if any(p in u for p in config.RADICAL_PATH_PREFIXES)]
    # PTW pages are covered by the feed; keep sermons/series/secret church/radical podcast
    keep = [u for u in keep if "/podcasts/pray-the-word/" not in u]
    return sorted(set(keep))

def harvest_radical(limit: int | None = None) -> list[dict]:
    urls = radical_page_urls()
    if limit:
        urls = urls[:limit]
    out = []
    for i, u in enumerate(urls, 1):
        r = get(u)
        if not r.ok:
            _log(f"radical page {u}: {r.status} {r.note}")
            continue
        meta = page_meta(r.text)
        title = meta["headline"] or meta["og_title"] or re.sub(r"\s*[–-]\s*Radical.*$", "", meta["title"])
        # scripture line on message pages: "In this message on Genesis 22, Pastor David Platt ..."
        body = strip_tags(r.text)
        m = re.search(r"(?:message|sermon|episode|session)[^.]{0,80}?\bon\s+([^,.]{3,80})", meta["description"] or body[:3000], re.I)
        extra = m.group(1) if m else ""
        src = "secret_church" if "/secret_church/" in u else ("radical_series" if "/series/" in u else "radical_message")
        out.append(make_entry(source=src, source_url=u, url=u, title=title, description=meta["description"],
                              author=meta["author"], era="platt", extra_ref_text=extra))
        if i % 25 == 0:
            _log(f"radical: {i}/{len(urls)}")
        time.sleep(config.REQUEST_SLEEP)
    _log(f"radical: {len(out)} pages")
    return out

def harvest_secret_church() -> list[dict]:
    out = []
    for u in config.SECRET_CHURCH_PAGES:
        r = get(u)
        if not r.ok:
            _log(f"secret church {u}: {r.status} {r.note}")
            continue
        meta = page_meta(r.text)
        title = meta["headline"] or meta["og_title"] or meta["title"]
        body = strip_tags(r.text)
        # session rows: "Session 1 ... Session 4"; most pages host sessions on the same URL
        sessions = sorted(set(re.findall(r"\b(Session\s+\d+)\b", body)))
        extra = " ".join(re.findall(r"\b(?:Genesis|Exodus|Ruth|Jonah|Matthew|1 Kings|2 Kings)\b[^.]{0,30}", body)[:5])
        out.append(make_entry(source="secret_church", source_url=u, url=u, title=title, description=meta["description"],
                              author=meta["author"] or "David Platt", era="platt", series="Secret Church",
                              extra_ref_text=extra))
        out[-1]["sessions"] = sessions
        time.sleep(config.REQUEST_SLEEP)
    _log(f"secret church: {len(out)} event pages")
    return out

# ---------- YouTube via yt-dlp ----------
def ytdlp_list(channel_url: str) -> list[dict]:
    """Flat listing of a channel's videos: id, title, url, duration, upload_date (when available)."""
    cmd = ["yt-dlp", "--flat-playlist", "--ignore-errors", "--no-warnings", "-J", channel_url]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    except FileNotFoundError:
        _log("yt-dlp not installed: pip install yt-dlp"); return []
    if not p.stdout.strip():
        _log(f"yt-dlp returned nothing for {channel_url}: {p.stderr[:300]}"); return []
    data = json.loads(p.stdout)
    vids = []
    for e in data.get("entries", []) or []:
        if not e or not e.get("id"):
            continue
        vids.append({"id": e["id"], "title": e.get("title", ""), "url": f"https://www.youtube.com/watch?v={e['id']}",
                     "duration": e.get("duration"), "upload_date": e.get("upload_date") or "",
                     "description": e.get("description") or ""})
    return vids

def harvest_youtube(key: str) -> list[dict]:
    url, era, default = config.YOUTUBE_CHANNELS[key]
    vids = ytdlp_list(url)
    out = []
    for v in vids:
        out.append(make_entry(source=f"youtube_{key}", source_url=url, url=v["url"], title=v["title"],
                              description=v["description"], published=v["upload_date"],
                              duration=str(v["duration"] or ""), era=era, channel_default=default))
    _log(f"youtube_{key}: {len(out)} videos")
    return out

# ---------- TWR360 (Radical's Secret Church ministry channel; sessions with audio) ----------
TWR_SERIES = {48: 1, 49: 2, 50: 3, 51: 4, 52: 5, 37: 6, 53: 7, 54: 8, 55: 9, 56: 11, 57: 12}  # series_id -> Secret Church number
def harvest_twr360() -> list[dict]:
    import base64
    out = []
    for sid, sc in TWR_SERIES.items():
        src = f"https://www.twr360.org/programs/ministry_id,2/series_id,{sid}"
        r = get(src)
        if not r.ok: _log(f"twr360 series {sid}: {r.status}"); continue
        progs = re.findall(r'href="(?:https://www\.twr360\.org)?/programs/view/id,(\d+)"[^>]*>\s*([^<]+?)\s*</a>', r.text)
        for pid, title in dict.fromkeys(progs):
            title = html_unescape(title)
            pr = get(f"https://www.twr360.org/programs/view/id,{pid}")
            mp3 = None
            if pr.ok:
                m = re.search(r"src:\s*'(https://[^']+\.mp3[^']*)'", pr.text)
                if m: mp3 = m.group(1)
                else:
                    for b64 in re.findall(r'mediahit/id,\d+/url,([A-Za-z0-9+/~=_-]+)', pr.text):
                        u = base64.b64decode(b64.replace("~", "=") + "==").decode(errors="ignore")
                        if ".mp3" in u: mp3 = u; break
            e = make_entry(source="twr360_secret_church", source_url=src,
                           url=f"https://www.twr360.org/programs/view/id,{pid}", title=f"Secret Church {sc} – {title}",
                           author="David Platt", era="platt", series=f"Secret Church {sc}")
            e["track"] = "overview"; e["speaker"] = "Platt"; e["audio_override"] = mp3; e["sc_season"] = sc
            mm = re.search(r"Part (\d+)", title); e["sc_episode"] = int(mm.group(1)) if mm else 0
            if not e["refs"]:  # a span only when the title states one ("Survey of the New Testament")
                bare = re.sub(r"\s*[-–,]?\s*Part \d+\s*$", "", title, flags=re.I)
                for pat, a, z in _GENRES:
                    if not re.search(r"\d", bare) and re.search(pat, bare, re.I):
                        from canon import CHAPTERS
                        e["refs"] = {b: {"chapters": list(range(1, CHAPTERS[b] + 1)), "verse_level": False, "whole_book": True, "raw": [bare]} for b in _span(a, z)}
                        e["refs_text"] = bare; break
            out.append(e); time.sleep(config.REQUEST_SLEEP)
    _log(f"twr360: {len(out)} sessions, {sum(1 for e in out if e['audio_override'])} with audio")
    return out

# ---------- The Church at Brook Hills: David Platt's sermons there (2013-2014) ----------
def harvest_brookhills() -> list[dict]:
    """The church's media archive, filtered to David Platt. Each sermon page states its title, date, series,
    passage(s) and an audio download, so nothing here is guessed."""
    base = "https://www.brookhills.org"
    slugs = []
    for page in range(1, 20):
        u = f"{base}/media/sermons/" + (f"page,{page}/" if page > 1 else "category,Sermon/") + "?speaker=David+Platt&category=Sermon"
        r = get(u)
        if not r.ok: _log(f"brookhills list page {page}: {r.status}"); break
        new = [x for x in dict.fromkeys(re.findall(r'href="/media/sermons/([a-z0-9-]+)"', r.text)) if not x.startswith(("page,", "category")) and x not in slugs]
        if not new: break
        slugs += new; time.sleep(config.REQUEST_SLEEP)
    out = []
    for slug in slugs:
        url = f"{base}/media/sermons/{slug}"
        r = get(url)
        if not r.ok: _log(f"brookhills {slug}: {r.status}"); continue
        t = r.text
        m_t = re.search(r'</nav>\s*<h1>(.*?)</h1>', t, re.S) or re.search(r'<h1>(.*?)</h1>', t, re.S)
        m_by = re.search(r'<div class="speakers">\s*By\s+([^<]+?)\s*</div>', t)
        m_d = re.search(r'<time datetime="(\d\d)/(\d\d)/(\d{4})"', t)
        m_ser = re.search(r'<nav class="breadcrumb">.*?<a [^>]*>([^<]+)</a>', t, re.S)
        m_a = re.search(r'<div class="action audio"><a href="(https://[^"]+)"', t) or re.search(r'href="(https://[^"]+_AUD\.mp4)"', t)
        refs = [re.sub(r"\s+", " ", html_unescape(x)).strip() for x in re.findall(r'<h4 class="verse">\s*([^<]+?)\s*</h4>', t.split('<footer>')[0])]
        if not (m_t and m_a and m_by and "Platt" in m_by.group(1)): _log(f"brookhills {slug}: skipped (title/audio/speaker missing)"); continue
        pub = f"{m_d.group(3)}-{m_d.group(1)}-{m_d.group(2)}" if m_d else ""
        e = make_entry(source="brookhills", source_url=f"{base}/media/sermons/category,Sermon/?speaker=David+Platt", url=url,
                       title=html_unescape(re.sub(r"<[^>]+>", "", m_t.group(1))).strip(), published=pub, author="David Platt", era="platt",
                       series=html_unescape(m_ser.group(1)).strip() if m_ser else "", extra_ref_text="; ".join(refs))
        e["speaker"] = "Platt"; e["speaker_evidence"] = "page-byline"; e["audio_override"] = m_a.group(1)
        out.append(e); time.sleep(config.REQUEST_SLEEP)
    _log(f"brookhills: {len(out)} Platt sermons, {sum(1 for e in out if e['refs'])} with a passage")
    return out

def harvest_brookhills_archive(skip=None) -> list[dict]:
    """Platt's Brook Hills sermons the church's site no longer lists, from data/brookhills_archive.json
    (tools/brookhills_archive.py: archived feeds and pages; audio checked on the church's current storage)."""
    path = os.path.join(DATA, "brookhills_archive.json")
    if not os.path.exists(path): return []
    # the church's current site already lists many of these: keep only sermons the app has from nowhere else
    norm = lambda t: re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()
    have = set(norm(e["title"]) for e in (skip or []))
    cat = os.path.join(DATA, "catalog.jsonl")
    if os.path.exists(cat):
        for l in open(cat, encoding="utf-8"):
            x = json.loads(l)
            if x.get("speaker") == "Platt" and x.get("source") != "brookhills_archive": have.add(norm(x.get("title")))
    out = []
    for s in json.load(open(path, encoding="utf-8")):
        if not s.get("audio") or not s.get("title") or norm(s["title"]) in have: continue
        e = make_entry(source="brookhills_archive", source_url=s.get("via") or "https://www.brookhills.org/media/sermons/",
                       url=s.get("page") or s.get("via") or s["audio"], title=s["title"], description=s.get("desc", ""),
                       published=s.get("date", ""), author=s.get("who", ""), era="platt", series=s.get("series", ""),
                       extra_ref_text="; ".join(s.get("verses") or []))
        e.update({"speaker": "Platt", "speaker_evidence": "church-byline", "audio_override": s["audio"], "track": "sermon"})
        if s.get("via") and s.get("via") != e["url"]: e["alt_urls"] = [s["via"]]
        out.append(e)
    _log(f"brookhills_archive: {len(out)} Platt sermons with the church's audio")
    return out

def harvest_mclean_api() -> list[dict]:
    """McLean Bible Church's own sermon data (what its app shows): every sermon names its preacher and carries the
    church's mp3, so Platt's are known for certain, including ones older than the podcast feed's newest 200."""
    base = "https://mclean.api.pocketplatform.io/v1/sermons?limit=100&page="
    out, page, pages = [], 1, 1
    while page <= pages and page < 50:
        r, _ = get_json(base + str(page))
        if not r: _log(f"mclean_api page {page}: no data"); break
        pages = int(((r.get("meta") or {}).get("pagination") or {}).get("total_pages") or 1)
        for x in r.get("data") or []:
            who = ((x.get("Speaker") or {}).get("Display_Name") or "").strip()
            audio = next((l["Link_URL"] for l in x.get("Links") or [] if l.get("Media_Type") == "audio" and l.get("Link_URL")), None)
            title = (x.get("Description") or "").strip()
            if not (audio and title): continue
            e = make_entry(source="mclean_api", source_url="https://mcleanbible.org/sermons/", url=audio, title=title,
                           published=(x.get("Sermon_Date") or "")[:10], author=who, era="platt",
                           extra_ref_text="; ".join(l.get("Reference") or l.get("Title") or "" for l in x.get("Scripture_Links") or [] if isinstance(l, dict)))
            e["speaker"] = "Platt" if re.search(r"\bplatt\b", who, re.I) else (f"guest:{who}" if who else "unknown")
            e["speaker_evidence"] = "church-app-speaker"
            e["audio_override"] = audio
            out.append(e)
        page += 1; time.sleep(config.REQUEST_SLEEP)
    _log(f"mclean_api: {len(out)} sermons, {sum(1 for e in out if e['speaker'] == 'Platt')} by David Platt")
    return out

# ---------- Buzzsprout archive: episodes older than the feed's newest 1,000 ----------
def harvest_buzzsprout_archive(key: str, show_id: int, feed_url: str, era: str = "platt") -> list[dict]:
    """The RSS feed stops at 1,000 items. The show's 'load more' pages (episodes.turbo_stream?page=N)
    each return a 1,000-episode window that moves back 25 episodes per page, so stepping 36 pages at a
    time walks the whole archive with overlap. Stops when a page adds nothing new."""
    seen, out, page = set(), [], 0
    blk = re.compile(r'<h3 id="title_episode_(\d+)"[^>]*>(.*?)</h3>\s*<p id="description_episode_\1"[^>]*>(.*?)</p>'
                     r'.*?<time datetime="([^"]+)"[^>]*>.*?</time>\s*<span\s*>[^<]*</span>\s*([\d:]+)', re.S)
    while page < 2000:
        r = get(f"https://www.buzzsprout.com/{show_id}/episodes.turbo_stream?page={page}", timeout=90)
        if not r.ok: _log(f"{key} archive page {page}: {r.status}"); break
        slugs = dict(re.findall(rf'href="/{show_id}/episodes/(\d+)-([\w-]+)"', r.text))
        new = 0
        for eid, title, desc, date, dur in blk.findall(r.text):
            if eid in seen or eid not in slugs: continue
            seen.add(eid); new += 1
            secs = 0
            for part in dur.split(":"): secs = secs * 60 + int(part)
            try: pub = datetime.strptime(date, "%B %d, %Y").date().isoformat()
            except ValueError: pub = date
            title = html_unescape(strip_tags(title)); url = f"https://www.buzzsprout.com/{show_id}/episodes/{eid}-{slugs[eid]}"
            alt = []
            if key == "ptw":
                slug = re.sub(r"[^a-z0-9]+", "-", re.sub(r"^#?\d+\s*[–-]\s*", "", title).lower()).strip("-")
                alt.append(f"https://radical.net/podcasts/pray-the-word/{slug}/")
            e = make_entry(source=key, source_url=feed_url, url=url, title=title, description=html_unescape(strip_tags(desc)),
                           published=pub, duration=str(secs), era=era, alt_urls=alt)
            e["audio_override"] = url + ".mp3"
            out.append(e)
        _log(f"{key} archive page {page}: +{new} (total {len(out)})")
        if new == 0: break
        # Pray the Word's pages are 1,000-episode windows (step 36); most shows page 25 at a time (step 1)
        page += 36 if new >= 500 else 1; time.sleep(config.REQUEST_SLEEP)
    return out

# ---------- YouTube-only teaching with audio hosted beside the app (tools/youtube_audio.py) ----------
_SC_NAMES = {"who am i": 22, "jonah": 23, "ruth": 24, "matthew": 25, "elijah": 26}
def harvest_youtube_audio() -> list[dict]:
    path = os.path.join(DATA, "youtube_audio.json")
    if not os.path.exists(path):
        return []
    from canon import CHAPTERS
    from refs import parse_refs, merge_refs
    out = []
    for v in json.load(open(path, encoding="utf-8")).values():
        if not v.get("asset"):
            continue
        d = v.get("upload_date") or ""
        pub = f"{d[:4]}-{d[4:6]}-{d[6:8]}" if re.fullmatch(r"\d{8}", d) else ""
        url = v.get("page") or f"https://www.youtube.com/watch?v={v['id']}"
        if v["channel"] == "radical_msg":  # David Platt's radical.net messages: passage from Radical's own Scripture tags
            e = make_entry(source="radical_message", source_url="https://radical.net/wp-json/wp/v2/message", url=url, title=v["title"],
                           published=pub, author="David Platt", era="platt", extra_ref_text=v.get("refs", ""))
            e.update({"speaker": "Platt", "speaker_evidence": "radical-message"})
        elif v["channel"] == "radical":
            e = make_entry(source="youtube_radical", source_url=config.YOUTUBE_CHANNELS["radical"][0], url=url,
                           title=v["title"], published=pub, duration=str(v.get("duration") or ""), era="platt",
                           channel_default="Platt")
            m = re.search(r"secret church\s*(\d+)", v["title"], re.I)
            if v.get("page"): e["source"] = "radical_vimeo"
            sc = int(m.group(1)) if m else next((n for k, n in _SC_NAMES.items() if k in v["title"].lower()), None)
            e.update({"speaker": "Platt", "track": "overview", "sc_season": sc})
            mm = re.search(r"session\s*(\d+)", v["title"], re.I); e["sc_episode"] = int(mm.group(1)) if mm else 0
            scope = next((x[3] for x in config.SECRET_CHURCH_EVENTS if x[0] == sc), "topical")
            if scope != "topical" and not e["refs"]:  # the event's stated scope (Jonah, Ruth, Matthew, Elijah)
                merged = merge_refs(parse_refs(scope)) or {scope: {"chapters": set(range(1, CHAPTERS[scope] + 1)),
                                                                   "verse_level": False, "whole_book": True, "raw": [scope]}}
                e["refs"] = {b: {"chapters": sorted(x["chapters"]), "verse_level": False,
                                 "whole_book": len(x["chapters"]) == CHAPTERS[b], "raw": [scope]} for b, x in merged.items()}
                e["refs_text"] = scope
        else:
            e = make_entry(source=v["source"], source_url="", url=url, title=v["title"], published=pub,
                           duration=str(v.get("duration") or ""), era="2819" if v["channel"] == "2819" else "pam-channel",
                           channel_default="PAM" if v["channel"] == "pam" else None)
        e["audio_override"] = v["asset"]
        out.append(e)
    _log(f"youtube_audio: {len(out)} items with hosted audio")
    return out

# ---------- orchestration ----------
ALL_SOURCES = ["fearless", "harvest_memphis", "village_chapel", "davey_archive", "brookhills_ia", "brookhills", "skip_archive", "skip_church", "skip_connect", "davey_sermons", "davey_wfth", "davey_journey", "ptw", "platt_messages", "secret_church", "secret_church_podcast", "twr360", "radical", "mclean", "2819_podcast",
               "youtube_2819", "youtube_pam", "youtube_victory", "victory_podcast"]

def run(sources: list[str], radical_limit: int | None = None):
    os.makedirs(DATA, exist_ok=True)
    existing = {}
    verified = os.path.join(DATA, "catalog_verified.jsonl")
    if not os.path.exists(CATALOG) and os.path.exists(verified):
        # first run on a fresh checkout: start from the shipped catalog so nothing already found is lost
        import shutil; shutil.copy(verified, CATALOG); _log(f"seeded {CATALOG} from catalog_verified.jsonl")
    pending = []  # placeholders: title known, link not captured yet (url == "")
    if os.path.exists(CATALOG):
        for line in open(CATALOG, encoding="utf-8"):
            e = json.loads(line)
            if e.get("url"): existing[e["url"]] = e
            else: pending.append(e)
    report = {"started": datetime.now(timezone.utc).isoformat(), "sources": {}}
    for s in sources:
        t0 = time.time(); entries = []
        try:
            if s == "ptw": entries = harvest_feed("ptw", config.PTW_FEED) + harvest_buzzsprout_archive("ptw", 112848, config.PTW_FEED)
            elif s == "platt_messages": entries = harvest_feed("platt_messages", config.PLATT_MESSAGES_FEED)
            elif s == "secret_church": entries = harvest_secret_church()
            elif s == "twr360": entries = harvest_twr360()
            elif s == "brookhills": entries = harvest_brookhills(); entries += harvest_brookhills_archive(entries)
            elif s == "radical": entries = harvest_radical(radical_limit)
            elif s == "secret_church_podcast": entries = harvest_itunes_podcast("secret_church_podcast", config.PODCAST_SEARCH_TERMS["secret_church"], r"secret church", "platt", channel_default="Platt")
            elif s == "fearless": entries = harvest_fearless()
            elif s == "harvest_memphis": entries = harvest_harvest_memphis()
            elif s == "village_chapel": entries = harvest_village_chapel()
            elif s == "davey_archive": entries = harvest_davey_archive()
            elif s == "brookhills_ia": entries = harvest_brookhills_ia()
            elif s == "mclean": entries = harvest_itunes_podcast("mclean_podcast", config.PODCAST_SEARCH_TERMS["mclean"], r"mclean", "platt") + harvest_mclean_api()
            elif s in config.DAVEY_FEEDS:
                sid, feed = config.DAVEY_FEEDS[s]
                entries = harvest_feed(s, feed, era="davey") + harvest_buzzsprout_archive(s, sid, feed, era="davey")
            elif s == "skip_archive": entries = harvest_skip_archive()
            elif s in config.SKIP_FEEDS: entries = harvest_skip(s, config.SKIP_FEEDS[s])
            elif s == "street_preachers": entries = [e for e in harvest_feed("street_preachers", "https://rss.buzzsprout.com/2524921.rss", era="pam-podcast")]
            elif s == "2819_podcast": entries = harvest_itunes_podcast("2819_podcast", config.PODCAST_SEARCH_TERMS["2819"], r"2819", "2819")
            elif s == "victory_podcast": entries = harvest_itunes_podcast("victory_podcast", config.PODCAST_SEARCH_TERMS["victory"], r"victory", "victory")
            elif s == "youtube_audio": entries = harvest_youtube_audio()
            elif s.startswith("youtube_"): entries = harvest_youtube(s.split("_", 1)[1])
            else: _log(f"unknown source {s}")
        except Exception as e:  # keep going; report the failure
            _log(f"{s}: ERROR {type(e).__name__}: {e}")
            report["sources"][s] = {"error": f"{type(e).__name__}: {e}"}
            continue
        from urllib.parse import urlparse
        _n = lambda t: re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()
        by_title = {}
        for x in existing.values():
            by_title.setdefault(_n(x.get("title")), x)
        added = merged = 0
        for e in entries:
            old_e = existing.get(e["url"])
            if old_e is None:
                twin = by_title.get(_n(e["title"]))
                same_voice = twin and (twin.get("speaker") == e.get("speaker") or "unknown" in (twin.get("speaker"), e.get("speaker")))   # one title, two preachers: two sermons
                if twin and same_voice and urlparse(twin["url"]).netloc != urlparse(e["url"]).netloc and e["source"] != "davey_archive" and twin.get("source") != "davey_archive":
                    old_e = twin  # same episode published on another host: keep the shipped id/url
                    if e["url"] not in twin.setdefault("alt_urls", []):
                        twin["alt_urls"].append(e["url"])
            if old_e is None:
                existing[e["url"]] = e; by_title.setdefault(_n(e["title"]), e); added += 1
            else:
                # curated fields win; only fill what is missing (audio, duration, dates, description)
                for k, v in e.items():
                    if k in ("id", "url", "alt_urls"): continue
                    if v and not old_e.get(k): old_e[k] = v
                if old_e.get("speaker") == "unknown" and e.get("speaker_evidence") == "church-app-speaker" and e.get("speaker") != "unknown":
                    old_e["speaker"], old_e["speaker_evidence"] = e["speaker"], e["speaker_evidence"]
                # a partial date ("2021") gives way to the feed's full date
                if e.get("published") and not re.search(r"\d{4}-\d{2}-\d{2}|\d{1,2} [A-Z][a-z]{2} \d{4}", old_e.get("published") or ""):
                    old_e["published"] = e["published"]
                # parser-mapped sources: take the fresh full description so the passage rules see all of it
                if e.get("description") and len(e["description"]) > len(old_e.get("description") or ""):
                    old_e["description"] = e["description"]
                merged += 1
        if s == "brookhills_ia":   # its file names drop apostrophes and colons: fold a sermon the app already has into it
            keep = {e["url"] for e in entries}   # and files this source now leaves out (Secret Church, shared sermons) go
            for u in [u for u, x in existing.items() if x.get("source") == "brookhills_ia" and u not in keep and entries]:
                del existing[u]; added -= 1
            dup = _ia_twins(existing)
            added -= len(dup); merged += len(dup)
        _log(f"{s}: {added} new, {merged} matched existing entries")
        report["sources"][s] = {"count": len(entries), "seconds": round(time.time() - t0, 1)}
    # the same Buzzsprout episode under two link forms (/112848/2213660 and /112848/episodes/2213660-slug):
    # keep the entry that shipped first (its id holds the listener's progress), fold the other into it
    shipped = set()
    try:
        first = subprocess.run(["git", "-C", os.path.dirname(__file__) or ".", "rev-list", "--max-parents=0", "HEAD"],
                               capture_output=True, text=True).stdout.split()[0]
        for l in subprocess.run(["git", "-C", os.path.dirname(__file__) or ".", "show", f"{first}:data/catalog_verified.jsonl"],
                                capture_output=True, text=True).stdout.splitlines():
            shipped.add(json.loads(l)["id"])
    except Exception:
        pass
    groups = {}
    for u, e in existing.items():
        m = re.search(r"buzzsprout\.com/\d+/(?:episodes/)?(\d+)", u)
        if m: groups.setdefault(m.group(1), []).append(u)
    folded = 0
    for eid, urls in groups.items():
        if len(urls) < 2: continue
        urls.sort(key=lambda u: (existing[u]["id"] not in shipped, "/episodes/" not in u))
        keep = existing[urls[0]]
        for u in urls[1:]:
            dup = existing.pop(u)
            for k, v in dup.items():
                if k in ("id", "url", "alt_urls"): continue
                if v and not keep.get(k): keep[k] = v
            if u not in keep.setdefault("alt_urls", []): keep["alt_urls"].append(u)
            folded += 1
    if folded: _log(f"folded {folded} duplicate Buzzsprout links into their shipped entries")
    # re-apply the passage rules to every parser-mapped entry (rules change; curated entries are untouched)
    from classify import remap
    for e in existing.values():
        remap(e)
    # a placeholder retires once the real episode (same title) has been harvested
    _t = lambda t: re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()
    found = {_t(e.get("title")) for e in existing.values()}
    def _segs(e):  # "SERIES | Name | Passage | Speaker" -> name-like segments
        return {_t(x) for x in (e.get("title") or "").split("|")[:-1] if _t(x) and not re.search(r"\d", x)}
    _pk = lambda e: (e.get("source"), tuple(sorted((b, tuple(d["chapters"])) for b, d in (e.get("refs") or {}).items())))
    by_pass = {}
    for e in existing.values():
        if e.get("refs"): by_pass.setdefault(_pk(e), []).append(_segs(e))
    def _found(p):
        if _t(p.get("title")) in found: return True
        return bool(p.get("refs")) and any(_segs(p) & segs for segs in by_pass.get(_pk(p), []))
    kept = [e for e in pending if not _found(e)]
    _log(f"placeholders: {len(pending)} -> {len(kept)} still waiting for a link")
    with open(CATALOG, "w", encoding="utf-8") as f:
        for e in list(existing.values()) + kept:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    report["catalog_total"] = len(existing) + len(kept)
    json.dump(report, open(REPORT, "w"), indent=2)
    _log(f"catalog: {len(existing) + len(kept)} entries -> {CATALOG}")
    return report

if __name__ == "__main__":
    run(sys.argv[1:] or ALL_SOURCES)
