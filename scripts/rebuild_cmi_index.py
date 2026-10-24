"""Пересобирает _index.json из всех .json файлов в data/cmi_text/."""
import json
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "cmi_text"
entries = []
for jf in sorted(OUT.glob("*.json")):
    if jf.name == "_index.json":
        continue
    d = json.loads(jf.read_text(encoding="utf-8"))
    entries.append({
        "file": d["file"],
        "stem": d["stem"],
        "page_count": d["page_count"],
        "char_count": d["char_count"],
        "topic_tags": d["topic_tags"],
        "txt_path": str(jf.with_suffix(".txt")),
        "json_path": str(jf),
    })

(OUT / "_index.json").write_text(
    json.dumps({"reports": entries, "total": len(entries)},
               ensure_ascii=False, indent=2),
    encoding="utf-8",
)
print(f"Готово: {len(entries)} отчётов")
print(f"Всего страниц: {sum(e['page_count'] for e in entries)}")
print(f"Всего символов: {sum(e['char_count'] for e in entries):,}")
for e in entries:
    print(f"  - {e['file']:<55} {e['page_count']:>3} стр.  {e['char_count']:>7,} симв.")
