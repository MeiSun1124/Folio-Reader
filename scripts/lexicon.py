"""Build an indexed, read-only lexicon from the two redistributed upstream archives."""
import gzip
import hashlib
import json
import pathlib
import sqlite3
import sys
import tarfile
import xml.etree.ElementTree as ET

root = pathlib.Path(__file__).resolve().parents[1]
out = root / "dist/resources/lexicon.sqlite"
sources = root / "resources/lexicon"
out.parent.mkdir(parents=True, exist_ok=True)
meta = out.with_suffix(".json")
expected = {"english-wordnet-2025.xml.gz":"9ca6d1dcb75f822fdd66617f7d9da48142ace38dd544d6ad5e2feca1674ad3fe",
            "freedict-eng-zho-2025.11.23.src.tar.xz":"78f6909786861809886201827e5e3d55dbf8e12f753d7a7183e785dbc574de8b",
            "wiktionary-core.jsonl.gz":"ea361e052a813554742a9cda075b21e85bdafac5564ec6498566add9b05b8c95"}
for name, digest in expected.items():
    with (sources / name).open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != digest:
            sys.exit("Dictionary input checksum mismatch: " + name)
if out.exists() and meta.exists() and out.stat().st_mtime > max(f.stat().st_mtime for f in [*sources.iterdir(), pathlib.Path(__file__)]):
    with out.open("rb") as f:
        if hashlib.file_digest(f,"sha256").hexdigest() == json.loads(meta.read_text())["sha256"]:
            sys.exit(0)
temp = out.with_suffix(".building")
temp.unlink(missing_ok=True)
db = sqlite3.connect(temp)
db.executescript("""
CREATE TABLE senses(word TEXT, pos TEXT, ipa TEXT, sense TEXT);
CREATE TABLE definitions(id TEXT PRIMARY KEY, definition TEXT, example TEXT);
CREATE TABLE wiki(word TEXT, body TEXT);
CREATE TABLE forms(form TEXT, lemma TEXT, label TEXT, pos TEXT, UNIQUE(form,lemma,label,pos));
CREATE TABLE bilingual(word TEXT, pos TEXT, ipa TEXT, chinese TEXT, english TEXT);
""")
with gzip.open(sources / "english-wordnet-2025.xml.gz", "rb") as stream:
    for _, element in ET.iterparse(stream):
        if element.tag == "LexicalEntry":
            lemma = element.find("Lemma")
            word = lemma.get("writtenForm").lower()
            ipa = lemma.findtext("Pronunciation", "")
            db.executemany("INSERT INTO senses VALUES(?,?,?,?)", [(word, lemma.get("partOfSpeech"), ipa, sense.get("synset")) for sense in element.findall("Sense")])
            for f in element.findall("Form"):
                spelling = f.get("writtenForm", "").lower()
                if spelling and spelling != word:
                    db.execute("INSERT OR IGNORE INTO forms VALUES(?,?,?,?)", (spelling, word, "WordNet 词形", lemma.get("partOfSpeech")))
            element.clear()
        elif element.tag == "Synset":
            db.execute("INSERT INTO definitions VALUES(?,?,?)", (element.get("id"), element.findtext("Definition", ""), json.dumps([e.text for e in element.findall("Example") if e.text], ensure_ascii=False)))
            element.clear()
with tarfile.open(sources / "freedict-eng-zho-2025.11.23.src.tar.xz") as archive:
    for _, element in ET.iterparse(archive.extractfile("eng-zho/eng-zho.tei")):
        if element.tag.endswith("}entry"):
            word = element.findtext("./{*}form/{*}orth", "").lower()
            pos = element.findtext(".//{*}pos", "")
            ipa = " · ".join(dict.fromkeys(e.text for e in element.findall("./{*}form/{*}pron") if e.text))
            for sense in element.findall("./{*}sense"):
                zh = "；".join(dict.fromkeys(e.text for e in sense.findall("./{*}cit[@type='trans']/{*}quote") if e.text))
                definitions = [e.text for e in sense.findall(".//{*}def") if e.text]
                for en in definitions or [""]:
                    db.execute("INSERT INTO bilingual VALUES(?,?,?,?,?)", (word, pos, ipa, zh, en))
            element.clear()
with gzip.open(sources / "wiktionary-core.jsonl.gz", "rt") as data:
    for line in data:
        item = json.loads(line)
        db.execute("INSERT INTO wiki VALUES(?,?)", (item["word"].lower(), line.strip()))
        for f in item.get("forms", []):
            tags = f.get("tags", [])
            if not {"alternative", "romanization", "canonical", "table-tags", "class"}.intersection(tags) and f["form"].lower() != item["word"].lower():
                db.execute("INSERT OR IGNORE INTO forms VALUES(?,?,?,?)", (f["form"].lower(), item["word"].lower(), " ".join(tags), item["pos"]))
db.executescript("CREATE INDEX word_wiki ON wiki(word); CREATE INDEX word_senses ON senses(word); CREATE INDEX word_bilingual ON bilingual(word);")
db.commit()
print("Offline English headwords", db.execute("SELECT COUNT(DISTINCT word) FROM senses").fetchone()[0], "bilingual", db.execute("SELECT COUNT(DISTINCT word) FROM bilingual").fetchone()[0])
db.close()
temp.replace(out)
with out.open("rb") as f:
    digest = hashlib.file_digest(f, "sha256").hexdigest()
meta.write_text(json.dumps({"version":"2026.10-core.2", "sha256":digest, "size":out.stat().st_size}))
