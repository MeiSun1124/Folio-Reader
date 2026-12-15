"""Make a compact, deterministic CC BY-SA supplement from the English Wiktionary extraction.
Input: the gzip English JSONL from Kaikki.org. Omit third-party quotations, media and non-English entries.
"""
import gzip
import json
import pathlib
import sqlite3
import sys

root = pathlib.Path(__file__).resolve().parents[1]
db = sqlite3.connect(root / "dist/resources/lexicon.sqlite")
words = {r[0] for r in db.execute("SELECT word FROM senses GROUP BY word ORDER BY count(*) DESC, word LIMIT 6000")}
words.update(r[0] for r in db.execute("SELECT DISTINCT word FROM bilingual WHERE instr(word,' ')>0"))
words.update("showcase|progress|barge into|be about to|about to|hold with|show off|take over|be involved in|be proud to|involved|proud|run|write|child|mysterious".split("|"))
out = root / "resources/lexicon/wiktionary-core.jsonl.gz"
count = 0
with gzip.open(sys.argv[1], "rt") as src, gzip.GzipFile(filename="", fileobj=out.open("wb"), mode="wb", mtime=0) as dst:
    for line in src:
        data = json.loads(line)
        word = data["word"]
        if word not in words or data.get("lang_code") != "en":
            continue
        entry = {"word": word, "pos": data["pos"]}
        entry["senses"] = [{"gloss": "; ".join(s.get("glosses", [])), "tags": s.get("tags", []),
                            "examples": [e["text"] for e in s.get("examples", []) if e.get("type") == "example" and e.get("text")]}
                           for s in data["senses"] if s.get("glosses") and "no-gloss" not in s.get("tags", [])]
        entry["ipa"] = list(dict.fromkeys(s["ipa"] for s in data.get("sounds", []) if s.get("ipa")))
        entry["forms"] = [f for f in data.get("forms", []) if f.get("form") and f.get("tags") and f.get("source") != "Inflection"]
        entry["translations"] = [{"word": t["word"], "sense": t.get("sense","")} for t in data.get("translations", [])
                                 if t.get("code") in ("zh", "cmn") and t.get("word")]
        entry["phrases"] = [p["word"] for p in data.get("derived", []) if " " in p.get("word", "")]
        dst.write((json.dumps({k:v for k,v in entry.items() if v}, ensure_ascii=False, separators=(",",":"))+"\n").encode())
        count += 1
print(count, "Wiktionary entries, compressed bytes", out.stat().st_size)
