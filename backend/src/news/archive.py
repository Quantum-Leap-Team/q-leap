"""Объединение публикаций из RSS и дополнительных архивов."""

import json
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qsl, urlencode, urlsplit
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")


def archive_key(row: dict) -> tuple:
    link = row.get("link")
    if isinstance(link, str) and link:
        try:
            url = urlsplit(link)
            if url.hostname and url.scheme in {"https", "http"}:
                query = [(k, v) for k, v in parse_qsl(url.query, keep_blank_values=True)
                         if not k.lower().startswith("utm_")]
                return "url", url.hostname.removeprefix("www."), url.path.rstrip("/"), urlencode(sorted(query))
        except ValueError:
            pass
        return "link", link
    return "title", row.get("source_id"), row.get("title")


def local_day(published: str) -> date:
    if len(published) == 10:
        return date.fromisoformat(published)
    value = datetime.fromisoformat(published)
    return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).astimezone(MOSCOW).date()


def write_backfill(
    rows: list[dict], output: Path, date_from: date, date_to: date, *, archive_dir: Path,
) -> list[dict]:
    """Сохраняет пополнение за заданный интервал и возвращает записанные публикации."""
    seen = set()
    for path in archive_dir.glob("*.jsonl"):
        if path == output:
            continue
        with path.open(encoding="utf-8") as archive:
            for line in archive:
                try:
                    existing = json.loads(line)
                except ValueError:
                    continue
                if isinstance(existing, dict):
                    seen.add(archive_key(existing))

    # Повторная выгрузка сохраняет записи источников, временно недоступных при повторе.
    previous = []
    if output.exists():
        with output.open(encoding="utf-8") as archive:
            previous = [json.loads(line) for line in archive if line.strip()]

    # При совпадении сохраняем самый информативный вариант, прежде всего лид из RSS.
    candidates = sorted([*previous, *rows], key=lambda item: bool(item.get("summary")), reverse=True)
    unique = []
    for item in candidates:
        if not item.get("title") or not item.get("link"):
            continue
        if item.get("source_id") == "interfax" and not urlsplit(item["link"]).path.startswith("/business/"):
            continue
        try:
            day = local_day(item.get("published") or "")
        except ValueError:
            continue
        if not date_from <= day <= date_to:
            continue
        key = archive_key(item)
        if key not in seen:
            seen.add(key)
            unique.append({key: value for key, value in item.items() if key != "fetched_at"})
    unique.sort(key=lambda item: (item["published"], item["link"]), reverse=True)
    if not unique:
        raise ValueError("в заданном интервале нет новых публикаций, файл не изменён")
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as file:
        for item in unique:
            file.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")
    staged = Path(file.name)
    staged.chmod(0o644)
    staged.replace(output)
    return unique
