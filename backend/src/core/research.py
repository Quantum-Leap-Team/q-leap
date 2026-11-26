"""
Гибридный поиск по аналитике Альфа-Банка (ЦМИ) — «позиция банка».

Улучшения относительно исходного RAG:
  * метаданные отчёта: человекочитаемое название, дата, свежесть (отчёт 2021 г.
    помечается как устаревший и понижается в выдаче);
  * очистка OCR-мусора (подписи осей графиков, обрывки таблиц);
  * абзацное чанкование + контекстный заголовок чанка «[Отчёт, дата]»;
  * гибридный поиск: BM25 (точные термины: «ОФЗ», «14,0%») + dense-эмбеддинги
    (смысловая близость), слияние Reciprocal Rank Fusion;
  * бустинг чанков, где банк формулирует собственную позицию
    («мы ожидаем», «наш прогноз») и совпадают факторы события.

Dense-часть подключается, только если доступен sentence-transformers;
без него работает BM25 — поиск никогда не «падает».
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import threading
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from functools import lru_cache
from typing import Optional

import numpy as np

from .data import DATA_DIR
from .taxonomy import FACTOR_PATTERNS

logger = logging.getLogger("qleap.core.research")

CMI_DIR = DATA_DIR / "cmi_text"
CACHE_DIR = DATA_DIR / "vector_index"

REPORT_META = {
    "ALFA-7M26": ("Макростатистика 7М26: данные по рынку труда не подтверждают охлаждения экономики", "2026-09-07"),
    "ALFA-Macro_Insights-Policy_Rate_11Sep": ("Ключевая ставка ЦБ РФ: ставка без изменения на 14,0%, риторика стала жестче", "2026-09-11"),
    "ALFA-consumption": ("Потребление на пике", "2026-08-05"),
    "ALFA-macro_stat1H26": ("Макростатистика 1П26: слабый рост 1П26 смещает прогноз роста ВВП на 0,1% за год", "2026-07-31"),
    "ALFA_Russian_Steels_1К21PreviewUpdate_15Apr2021": ("Российская сталь: ралли цен продолжается; прогноз результатов за 1К21", "2021-04-15"),
    "FI_Strategy_3Q26_22072026": ("Тактический взгляд на 3-й квартал 2026 года: время собирать камни", "2026-07-22"),
    "Gold_digest_August26": ("Обзор рынка золота, август 2026", "2026-08-31"),
    "Inflation_tracker_02": ("Инфляция 25–31 августа: основные выводы", "2026-09-02"),
    "Бонд_Бриф_14092026": ("Бонд Бриф: итоги недели", "2026-09-14"),
}

STOP = set("""и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было
вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж
вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтобы без будто чего
раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы
нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас
про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им
более всегда конечно всю между это также г гг см рис""".split())

VIEW_RE = re.compile(r"мы (?:ожида|полага|считае|сохраня|прогнозир|понизил|повысил|переставля|ориентиру)|"
                     r"наш\w* (?:прогноз|оценк|базов|ожидани)|по нашим оценкам|по нашей оценке|рекомендуем",
                     re.IGNORECASE)


_ENDINGS = sorted("""ями ами ого его ому ему ыми ими иях ях ах ых их ой ей ий ый ая яя ое ее ые ие ов ев ам ям ом ем
ую юю ость ости ия ие ий а я о е ы и у ю ь""".split(), key=len, reverse=True)


def _stem(t: str) -> str:
    """Лёгкий стеммер для русского: срез типовых окончаний + обрезка до 6 символов."""
    if t[0].isdigit() or not re.match(r"[а-яё]", t):
        return t
    if len(t) > 4:
        for e in _ENDINGS:
            if t.endswith(e) and len(t) - len(e) >= 3:
                t = t[: -len(e)]
                break
    return t[:6]


def _tokens(text: str) -> list[str]:
    toks = re.findall(r"[a-zа-яё0-9]+(?:[.,]\d+)?", text.lower().replace("ё", "е"))
    return [_stem(t) for t in toks if t not in STOP and len(t) >= 2]


def _is_garbage(line: str) -> bool:
    s = line.strip()
    if not s:
        return False
    if s.startswith(("Источник", "Источники", "Рис.", "Рисунок", "Таблица")):
        return True
    words = re.findall(r"[A-Za-zА-Яа-яЁё]{3,}", s)
    tokens = s.split()
    if len(tokens) >= 4 and len(words) / max(len(tokens), 1) < 0.45:
        return True
    return len(s) < 25 and not re.search(r"[а-яё]{4,}", s.lower())


HEADER_RE = re.compile(r"^(центр макроэкономического анализа|ЦЕНТР МАКРОЭКОНОМИЧЕСКОГО АНАЛИЗА)\s*", re.IGNORECASE)
BULLET_RE = re.compile(r"^(?:[ЧОоe©®•\-—–]|\(О)\s+")


def _clean_line(ln: str) -> Optional[str]:
    s = HEADER_RE.sub("", ln.strip())
    if ln.strip() and not s:
        return None
    return BULLET_RE.sub("", s)


@dataclass
class Chunk:
    id: str
    stem: str
    title: str
    date: str
    stale: bool
    text: str
    has_view: bool
    factors: list[str] = field(default_factory=list)

    def citation(self) -> dict:
        return {"id": self.id, "type": "bank_research", "title": self.title, "date": self.date,
                "stale": self.stale, "stem": self.stem}


def _build_chunks(target: int = 750) -> list[Chunk]:
    idx_path = CMI_DIR / "_index.json"
    stems = [r["stem"] for r in json.loads(idx_path.read_text(encoding="utf-8"))["reports"]] \
        if idx_path.exists() else [p.stem for p in CMI_DIR.glob("*.txt")]
    chunks: list[Chunk] = []
    for stem in stems:
        p = CMI_DIR / f"{stem}.txt"
        if not p.exists():
            continue
        title, d = REPORT_META.get(stem, (stem, ""))
        stale = bool(d) and (date(2026, 10, 24) - date.fromisoformat(d)).days > 365
        lines = [_clean_line(ln) for ln in p.read_text(encoding="utf-8").splitlines() if not _is_garbage(ln)]
        lines = [ln for ln in lines if ln is not None]
        # Абзацы — по пустым строкам; склеиваем переносы строк внутри абзаца.
        paras, buf = [], []
        for ln in lines:
            if ln.strip():
                buf.append(ln.strip())
            elif buf:
                paras.append(" ".join(buf)); buf = []
        if buf:
            paras.append(" ".join(buf))
        cur, n = "", 0
        for para in paras:
            if len(cur) + len(para) > target and cur:
                chunks.append(_mk_chunk(stem, title, d, stale, n, cur)); n += 1
                cur = ""
            cur = (cur + " " + para).strip()
        if len(cur) > 80:
            chunks.append(_mk_chunk(stem, title, d, stale, n, cur))
    return chunks


def _mk_chunk(stem, title, d, stale, n, text) -> Chunk:
    factors = sorted({f for pat, f in FACTOR_PATTERNS if re.search(pat, text, re.IGNORECASE)})
    return Chunk(id=f"bank:{stem}#{n}", stem=stem, title=title, date=d, stale=stale,
                 text=text, has_view=bool(VIEW_RE.search(text)), factors=factors)


class BM25:
    def __init__(self, docs: list[list[str]], k1: float = 1.4, b: float = 0.75):
        self.docs = docs
        self.k1, self.b = k1, b
        self.avgdl = sum(len(d) for d in docs) / max(len(docs), 1)
        df = Counter()
        for d in docs:
            df.update(set(d))
        n = len(docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}
        self.tf = [Counter(d) for d in docs]

    def scores(self, query: list[str]) -> np.ndarray:
        out = np.zeros(len(self.docs))
        for i, (tf, d) in enumerate(zip(self.tf, self.docs)):
            denom_base = self.k1 * (1 - self.b + self.b * len(d) / self.avgdl)
            s = 0.0
            for t in query:
                if t in tf:
                    f = tf[t]
                    s += self.idf.get(t, 0) * f * (self.k1 + 1) / (f + denom_base)
            out[i] = s
        return out


class ResearchIndex:
    def __init__(self):
        self.chunks = _build_chunks()
        self.bm25 = BM25([_tokens(f"{c.title} {c.text}") for c in self.chunks])
        self._dense: Optional[np.ndarray] = None
        self._dense_state = "not_loaded"
        self._dense_thread: Optional[threading.Thread] = None
        self._dense_stop = threading.Event()

    # -------------------------------------------------------------- dense
    def _ensure_dense(self) -> bool:
        if self._dense_state == "ready":
            return True
        if self._dense_state in ("unavailable", "loading"):
            return False
        if os.environ.get("QLEAP_DENSE", "1") == "0":
            self._dense_state = "unavailable"
            return False
        # векторы отчётов считаются в фоне: запрос не ждёт модель, пока идёт расчёт — поиск BM25
        self._dense_state = "loading"
        self._dense_stop.clear()
        self._dense_thread = threading.Thread(target=self._build_dense, daemon=True, name="research-dense")
        self._dense_thread.start()
        return False

    def _build_dense(self) -> None:
        try:
            from ..rag.embeddings import MODEL_NAME, embed_texts
        except Exception:
            self._dense_state = "unavailable"
            return
        try:
            texts = [f"[{c.title}, {c.date}] {c.text}" for c in self.chunks]
            h = hashlib.sha1(("|".join(texts) + MODEL_NAME).encode("utf-8")).hexdigest()[:12]
            cache = CACHE_DIR / f"research_{h}.npy"
            if cache.exists():
                self._dense = np.load(cache)
                if not np.isfinite(self._dense).all():  # битый кеш — пересчитаем
                    cache.unlink()
                    self._dense = None
            if self._dense is None:
                if self._dense_stop.is_set():
                    # приложение останавливается: тяжёлый расчёт не начинаем, повторим при следующем старте
                    self._dense_state = "not_loaded"
                    return
                self._dense = np.array(embed_texts(texts, batch_size=16, show_progress=False), dtype=np.float32)
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                np.save(cache, self._dense)
            self._embed = embed_texts
            self._dense_state = "ready"
        except Exception as exc:
            logger.warning("dense-поиск недоступен: %s", exc)
            self._dense_state = "unavailable"

    def shutdown(self, timeout: float = 5.0) -> bool:
        """Остановить фоновый расчёт dense-индекса (вызывается при остановке приложения)."""
        self._dense_stop.set()
        thread = self._dense_thread
        if thread is not None and thread.is_alive():
            thread.join(timeout)
            return not thread.is_alive()
        return True

    @property
    def mode(self) -> str:
        return "hybrid (BM25 + dense, RRF)" if self._dense_state == "ready" else "BM25"

    # -------------------------------------------------------------- search
    def search(self, query: str, k: int = 5, factors: Optional[list[str]] = None,
               prefer_view: bool = True, use_dense: bool = True) -> list[dict]:
        q = _tokens(query)
        bm = self.bm25.scores(q)
        rankings = [np.argsort(-bm)]
        dense_scores = None
        if use_dense and self._ensure_dense():
            try:
                qv = np.array(self._embed([query], show_progress=False), dtype=np.float32)[0]
                with np.errstate(all="ignore"):  # на macOS (Accelerate) numpy шумит предупреждениями при корректном результате
                    dense_scores = self._dense @ qv
                if not np.isfinite(dense_scores).all():
                    raise ValueError("в эмбеддингах есть NaN/inf")
                rankings.append(np.argsort(-dense_scores))
            except Exception as exc:  # модель недоступна — работаем на BM25
                logger.warning("dense-поиск отключён: %s", exc)
                self._dense_state = "unavailable"
                dense_scores = None
        fused = np.zeros(len(self.chunks))
        for ranking in rankings:
            for rank, i in enumerate(ranking[:60]):
                fused[i] += 1.0 / (60 + rank + 1)
        # Бусты: позиция банка, совпадение факторов, штраф за устаревший отчёт.
        fset = set(factors or [])
        bm_floor = 0.3 * float(bm.max()) if bm.max() > 0 else 0.0
        for i, c in enumerate(self.chunks):
            weak_bm = bm[i] <= bm_floor
            weak_dense = dense_scores is None or dense_scores[i] < 0.35
            if weak_bm and weak_dense:
                fused[i] = 0
                continue
            mult = 1.0
            if prefer_view and c.has_view:
                mult *= 1.15
            if fset and fset & set(c.factors):
                mult *= 1 + 0.1 * len(fset & set(c.factors))
            if c.stale:
                mult *= 0.6
            fused[i] *= mult
        order = [i for i in np.argsort(-fused) if fused[i] > 0][:k]
        out = []
        for i in order:
            c = self.chunks[i]
            out.append({
                **c.citation(),
                "text": c.text,
                "has_view": c.has_view,
                "factors": c.factors,
                "score": round(float(fused[i]), 5),
                "bm25": round(float(bm[i]), 3),
                "dense": round(float(dense_scores[i]), 3) if dense_scores is not None else None,
                "view_quotes": [BULLET_RE.sub("", s.strip()) for s in re.split(r"(?<=[.!?])\s+", c.text)
                                if VIEW_RE.search(s) and 30 < len(s) < 450][:2],
            })
        return out

    def get(self, chunk_id: str) -> Optional[dict]:
        for c in self.chunks:
            if c.id == chunk_id:
                return {**c.citation(), "text": c.text, "has_view": c.has_view, "factors": c.factors}
        return None

    def reports(self) -> list[dict]:
        seen = {}
        for c in self.chunks:
            r = seen.setdefault(c.stem, {"stem": c.stem, "title": c.title, "date": c.date,
                                         "stale": c.stale, "chunks": 0, "views": 0})
            r["chunks"] += 1
            r["views"] += int(c.has_view)
        return sorted(seen.values(), key=lambda r: r["date"], reverse=True)


@lru_cache(maxsize=1)
def get_research() -> ResearchIndex:
    return ResearchIndex()
