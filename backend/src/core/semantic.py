"""
Смысловая близость «новость ↔ профиль компании», матрица эмбеддингов 546 ОКВЭД
и семантический поиск факторов (BGE-M3 / MiniLM).

Три задачи на едином кеше векторов без задержки выдачи ленты:
  1. Близость «новость ↔ профиль компании» (embeddings или lexical TF-IDF, пока модель грузится).
  2. Предрассчитанная матрица эмбеддингов всех уникальных видов деятельности ОКВЭД из профилей
     (546 × D ≈ 2 МБ, с дисковым кешем `.npy`): для любой новости с готовым вектором за ~0,1 мс
     матричным умножением `event_vec @ okved_matrix.T` находит топ-5 самых близких по смыслу кодов ОКВЭД
     вообще без ручных словарей синонимов.
  3. Предрассчитанная матрица семантических прототипов факторов (FACTORS): находит факторы влияния,
     которые не поймали регулярные выражения в events.py.

QLEAP_SEMANTIC=0 отключает слой целиком.
"""

from __future__ import annotations

from collections import Counter
import hashlib
import logging
import math
import os
from pathlib import Path
import re
import threading
from typing import Optional
import warnings

import numpy as np

from .data import DATA_DIR, get_store
from .taxonomy import FACTORS, OKVED_KEYWORDS, SECTION_KEYWORDS
from .tokenizer import _tokens

logger = logging.getLogger("qleap.core.semantic")

ENABLED = os.environ.get("QLEAP_SEMANTIC", "1") != "0"
MIN_POOL = 12  # на малом наборе статистика по пулу ненадёжна
CACHE_DIR: Path = DATA_DIR / "vector_index"

# Пороги семантического матчинга по матрице 546 ОКВЭД и прототипам факторов
OKVED_Z_MIN = 3.2          # минимум стандартных отклонений над средним по 546 кодам ОКВЭД
OKVED_SIM_MIN = 0.42       # минимальный косинус с очищенным названием ОКВЭД
OKVED_TOP_K = 5            # сколько ближайших ОКВЭД возвращать для новости
FACTOR_SIM_MIN = 0.48      # минимальный косинус с семантическим прототипом фактора
FACTOR_Z_MIN = 2.1         # минимум z-оценки по всем 29 факторам
FACTOR_TOP_K = 2           # максимум дополнительных семантических факторов на новость

_lock = threading.Lock()
_state = {"embedder": "not_loaded"}  # not_loaded | loading | ready | unavailable
_event_vecs: dict[str, np.ndarray] = {}
_company_vecs: dict[str, np.ndarray] = {}

# Матрица 546 уникальных ОКВЭД: [(code, raw_name, clean_name)], shape (N, D)
_okved_index: dict[str, object] = {"entries": None, "matrix": None, "code_to_idx": None}
# Матрица прототипов факторов: [factor_id], shape (F, D)
_factor_index: dict[str, object] = {"factors": None, "matrix": None}

# Развёрнутые семантические описания факторов для BGE-M3 / MiniLM (ловят смысл без точных слов регулярок)
FACTOR_PROTOTYPES: dict[str, str] = {
    "key_rate": "Денежно-кредитная политика, стоимость заимствований и кредитов для бизнеса, ужесточение или смягчение ставок финансирования.",
    "fx_rub": "Колебания валютного курса рубля к доллару и евро, ослабление или укрепление национальной валюты, валютная переоценка.",
    "fx_cny": "Расчёты в юанях, платежи и переводы с банками Китая, курс юаня и китайская ликвидность.",
    "import_costs": "Удорожание и усложнение ввоза зарубежных комплектующих, сырья, оборудования, таможенные пошлины на импорт.",
    "export_access": "Доступ российских экспортёров на внешние рынки сбыта, экспортная выручка, квоты и вывозные пошлины.",
    "consumer_demand": "Покупательская активность населения, оборот розничной торговли и сферы услуг, изменение реальных доходов граждан.",
    "inflation": "Ускорение роста цен в экономике, удорожание себестоимости, сырья и производственных издержек предприятий.",
    "labor": "Кадровый голод, нехватка квалифицированных рабочих и специалистов, рост фонда оплаты труда и зарплатная гонка.",
    "oil_gas": "Мировые цены на нефть и природный газ, добыча и переработка углеводородов, нефтегазовые доходы и топливный демпфер.",
    "metals": "Конъюнктура рынка чёрных и цветных металлов, прокат стали, медь, алюминий, никель и горнорудное сырьё.",
    "agri": "Сельское хозяйство, урожай зерновых и масличных культур, продовольственное сырьё, удобрения и агропромышленный комплекс.",
    "gold": "Котировки золота и драгоценных металлов, золотодобыча и защитные резервные активы.",
    "construction": "Жилищное и коммерческое строительство, девелопмент, выдача ипотеки, ввод недвижимости и инфраструктурные объекты.",
    "budget": "Государственные расходы, казначейское финансирование, субсидии предприятиям, национальные проекты и госзакупки.",
    "tax_burden": "Изменение налогообложения бизнеса, налог на прибыль, НДС, акцизы, сборы и фискальная нагрузка.",
    "sanctions": "Внешние санкционные ограничения, блокировки активов, экспортный контроль и вторичные санкции.",
    "bond_market": "Рынок корпоративных и государственных облигаций ОФЗ, доходности долговых размещений и рефинансирование долга.",
    "fin_regulation": "Банковский надзор, нормативы достаточности капитала и резервирования, регулирование финансовых организаций.",
    "logistics": "Грузовые перевозки, железнодорожные и морские маршруты, перевалка в портах, складская логистика и стоимость фрахта.",
    "economic_growth": "Динамика валового внутреннего продукта, деловая и промышленная активность, охлаждение или подъём экономики.",
    "pharma_regulation": "Государственное регулирование цен и закупок лекарственных препаратов, медицинских изделий и фармацевтики.",
    "tariffs": "Индексация регулируемых тарифов естественных монополий на передачу электроэнергии, газ, тепло, воду и грузовые ж/д перевозки.",
    "energy_fuel": "Оптовые и розничные цены на бензин, дизельное топливо, мазут и электроэнергию для промышленных потребителей.",
    "localization": "Импортозамещение промышленной продукции, требования к российской локализации производства и спецконтракты.",
    "fx_regulation": "Валютный контроль внешнеторговых контрактов, репатриация валютной выручки и трансграничные расчёты по ВЭД.",
    "competition": "Антимонопольное регулирование рынков, контроль комиссий маркетплейсов, защита конкуренции и пресечение картелей.",
    "digital": "Государственная поддержка ИТ-отрасли, реестр отечественного программного обеспечения и цифровая трансформация бизнеса.",
    "cyber_risk": "Информационная безопасность, хакерские кибератаки на инфраструктуру компаний, утечки персональных данных и оборотные штрафы.",
    "compliance_legal": "Обязательная маркировка товаров Честный ЗНАК, антиотмывочный комплаенс 115-ФЗ, контрольно-надзорные проверки и штрафы.",
}

_PAREN_EXCL_RE = re.compile(r"\(\s*(?:кроме|за\s+исключением)[^)]*\)", re.IGNORECASE)
_TAIL_EXCL_RE = re.compile(
    r"(?:,\s*|\s+)(?:кроме|за\s+исключением)\b[^;.]*|,\s*не\s+включен\w*\s+в\s+друг\w*\s+группиров\w*",
    re.IGNORECASE,
)
_OKVED_BOILER_RE = re.compile(
    r"\b(?:деятельность\s+по\s+предоставлению|деятельность\s+по|деятельность|производство\s+прочих|"
    r"торговля\s+оптовая|торговля\s+розничная|предоставление\s+прочих|прочих|прочая|прочие|"
    r"в\s+специализированных\s+магазинах|для\s+бизнеса|и\s+предприятий\s+торговли|"
    r"не\s+включенных\s+в\s+другие\s+группировки)\b",
    re.IGNORECASE,
)


def clean_okved_for_embedding(name: str) -> str:
    """Очищает название ОКВЭД от исключений («кроме …») и шаблонного канцелярита («Торговля оптовая прочими …»),
    чтобы эмбеддинг BGE-M3 фокусировался на реальном предмете деятельности."""
    s = _PAREN_EXCL_RE.sub(" ", name or "")
    s = _TAIL_EXCL_RE.sub("", s)
    s = _OKVED_BOILER_RE.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip(" ,;.")
    return s if len(s) >= 3 else (name or "").strip()


# --------------------------------------------------------------------------- #
# Тексты
# --------------------------------------------------------------------------- #
def _plain(pattern: str) -> str:
    """Регулярное выражение отраслевого слова → обычное слово: «лекарств\\w*» → «лекарств»."""
    return re.sub(r"\\w\*|\\b|[\\^$()?+|]", "", pattern).strip()


def profile_text(ctx: dict) -> str:
    c = ctx["company"]
    parts = [f"Компания: {c.get('okved') or 'отрасль не указана'}."]
    if c.get("section_name"):
        parts.append(f"Отрасль: {c['section_name']}.")
    if c.get("fts_countries"):
        parts.append("Внешнеэкономическая деятельность, страны: " + ", ".join(c["fts_countries"][:6]) + ".")
    cps = ctx.get("counterparties", {})
    for key, title in (("suppliers", "Поставщики"), ("customers", "Покупатели")):
        names = []
        for x in cps.get(key, [])[:5]:
            names.append(x.get("okved") or x.get("section_name") or "")
        names = [n for n in names if n]
        if names:
            parts.append(f"{title}: " + "; ".join(names) + ".")
    members = [m.get("okved") for m in c.get("group", {}).get("members", [])[:5] if m.get("okved")]
    if members:
        parts.append("Компании группы: " + "; ".join(members) + ".")
    code = str(c.get("okved_code") or "")
    words: list[str] = []
    words += [_plain(w) for w in SECTION_KEYWORDS.get(c.get("section") or "", [])]
    for prefix, kws in OKVED_KEYWORDS.items():
        if code.startswith(prefix):
            words += [_plain(w) for w in kws]
    words = [w for w in dict.fromkeys(words) if len(w) >= 3]
    if words:
        parts.append("Темы: " + ", ".join(words[:12]) + ".")
    return " ".join(parts)


def event_text(ev: dict) -> str:
    return f"{ev.get('title', '')}. {(ev.get('summary') or '')[:300]}".strip()


# --------------------------------------------------------------------------- #
# Эмбеддер и матрицы ОКВЭД / факторов
# --------------------------------------------------------------------------- #
def _safe_matmul(vec_or_mat: np.ndarray, mat_t: np.ndarray) -> np.ndarray:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        out = vec_or_mat @ mat_t
    return np.nan_to_num(out, nan=0.0, posinf=0.0, neginf=0.0)


def _encode(texts: list[str]) -> Optional[np.ndarray]:
    try:
        from ..rag.embeddings import embed_texts
        return np.array(embed_texts(texts, batch_size=32, show_progress=False), dtype=np.float32)
    except Exception as exc:
        if _state["embedder"] != "ready":
            if _state["embedder"] != "unavailable":
                logger.info("модель эмбеддингов недоступна, работает словарный режим: %s", exc)
            _state["embedder"] = "unavailable"
        return None


def _model_tag() -> str:
    try:
        from ..rag.embeddings import MODEL_NAME
        return MODEL_NAME
    except Exception:
        return "default"


def _normalize_okved_code(value: object) -> str:
    code = str(value).strip()
    if not re.fullmatch(r"\d{1,2}(?:\.\d+)*", code):
        return ""
    division, dot, rest = code.partition(".")
    return division.zfill(2) + (dot + rest if rest and rest != "0" else "")


def _ensure_okved_matrix() -> bool:
    """Кодирует все 546 уникальных ОКВЭД из company_profiles.parquet один раз и кеширует на диск (~2 МБ)."""
    if _okved_index["matrix"] is not None:
        return True
    try:
        df = get_store().profiles[["MAINOKVED_CODE", "MAINOKVED_NAME"]].dropna().drop_duplicates()
    except Exception as exc:
        logger.warning("Не удалось прочитать каталог ОКВЭД для матрицы эмбеддингов: %s", exc)
        return False

    seen: dict[str, tuple[str, str, str]] = {}
    for raw_code, raw_name in df.itertuples(index=False, name=None):
        code = _normalize_okved_code(raw_code)
        if code and isinstance(raw_name, str) and code not in seen:
            seen[code] = (code, raw_name, clean_okved_for_embedding(raw_name))
    entries = sorted(seen.values(), key=lambda x: x[0])
    if not entries:
        return False

    texts = [item[2] for item in entries]
    digest = hashlib.sha1(("|".join(f"{c}:{t}" for c, _, t in entries) + _model_tag()).encode("utf-8")).hexdigest()[:12]
    cache_file = CACHE_DIR / f"okved_546_{digest}.npy"
    mat: Optional[np.ndarray] = None
    if cache_file.exists():
        try:
            loaded = np.load(cache_file)
            if loaded.shape[0] == len(entries) and np.isfinite(loaded).all():
                mat = loaded.astype(np.float32, copy=False)
        except Exception:
            mat = None

    if mat is None:
        mat = _encode(texts)
        if mat is None:
            return False
        try:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            np.save(cache_file, mat)
        except OSError:
            pass

    with _lock:
        _okved_index["entries"] = entries
        _okved_index["matrix"] = mat
        _okved_index["code_to_idx"] = {c: idx for idx, (c, _, _) in enumerate(entries)}
    return True


def _ensure_factor_matrix() -> bool:
    """Кодирует семантические прототипы 29 факторов и кеширует на диск."""
    if _factor_index["matrix"] is not None:
        return True
    fids = [fid for fid in FACTORS if fid in FACTOR_PROTOTYPES]
    texts = [f"{FACTORS[fid]['label']}. {FACTOR_PROTOTYPES[fid]}" for fid in fids]
    digest = hashlib.sha1(("|".join(texts) + _model_tag()).encode("utf-8")).hexdigest()[:12]
    cache_file = CACHE_DIR / f"factors_{digest}.npy"
    mat: Optional[np.ndarray] = None
    if cache_file.exists():
        try:
            loaded = np.load(cache_file)
            if loaded.shape[0] == len(fids) and np.isfinite(loaded).all():
                mat = loaded.astype(np.float32, copy=False)
        except Exception:
            mat = None

    if mat is None:
        mat = _encode(texts)
        if mat is None:
            return False
        try:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            np.save(cache_file, mat)
        except OSError:
            pass

    with _lock:
        _factor_index["factors"] = fids
        _factor_index["matrix"] = mat
    return True


def warm(events: Optional[list[dict]] = None) -> None:
    """Загрузить модель, подготовить матрицы 546 ОКВЭД + факторов и посчитать векторы новостей."""
    if not ENABLED or _state["embedder"] in ("loading", "ready", "unavailable"):
        return
    _state["embedder"] = "loading"
    probe = _encode(["проверка модели"])
    if probe is None:
        return
    _ensure_okved_matrix()
    _ensure_factor_matrix()
    added = _ensure_event_vecs(events) if events else 0
    if events:
        enrich_events_semantic(events)
    _state["embedder"] = "ready"
    if added > 0:
        from .news_service import recluster
        recluster()


def warm_async(events_provider) -> None:
    threading.Thread(target=lambda: warm(events_provider()), daemon=True).start()


def mode() -> str:
    if not ENABLED:
        return "off"
    return "embeddings" if _state["embedder"] == "ready" else "lexical"


def _key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _ensure_event_vecs(events: list[dict]) -> int:
    todo = [(e, _key(event_text(e))) for e in events]
    todo = [(e, k) for e, k in todo if k not in _event_vecs]
    if not todo:
        return 0
    vecs = _encode([event_text(e) for e, _ in todo])
    if vecs is None:
        return 0
    with _lock:
        for (_, k), v in zip(todo, vecs):
            _event_vecs[k] = v
    return len(todo)


def cached_similarity(a: dict, b: dict) -> Optional[float]:
    """Косинус векторов двух новостей, если оба уже посчитаны; модель здесь не вызывается."""
    va, vb = _event_vecs.get(_key(event_text(a))), _event_vecs.get(_key(event_text(b)))
    if va is None or vb is None:
        return None
    return float(_safe_matmul(va, vb) / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-9))


def top_okveds_for_event(
    ev: dict,
    top_k: int = OKVED_TOP_K,
    min_sim: float = OKVED_SIM_MIN,
    min_z: float = OKVED_Z_MIN,
) -> list[dict]:
    """За ~0,1 мс матричным умножением `event_vec @ okved_matrix.T` находит топ-K ближайших по смыслу
    кодов ОКВЭД из всех 546 уникальных профилей без вызова модели в пути запроса."""
    mat = _okved_index["matrix"]
    entries = _okved_index["entries"]
    vec = _event_vecs.get(_key(event_text(ev)))
    if mat is None or entries is None or vec is None or mat.shape[1] != vec.shape[0]:
        return []
    scores = _safe_matmul(vec, mat.T)
    std = float(scores.std())
    if std < 1e-6:
        return []
    mean = float(scores.mean())
    top_idx = scores.argsort()[::-1][:top_k]
    out: list[dict] = []
    for i in top_idx:
        sim = float(scores[i])
        z = (sim - mean) / std
        if sim < min_sim or z < min_z:
            continue
        code, raw_name, _ = entries[int(i)]
        out.append({"code": code, "name": raw_name, "sim": round(sim, 3), "z": round(z, 2)})
    return out


def semantic_factors_for_event(
    ev: dict,
    top_k: int = FACTOR_TOP_K,
    min_sim: float = FACTOR_SIM_MIN,
    min_z: float = FACTOR_Z_MIN,
) -> list[dict]:
    """Семантический поиск факторов (BGE-M3), которые не поймали регулярные выражения в events.py."""
    mat = _factor_index["matrix"]
    fids = _factor_index["factors"]
    vec = _event_vecs.get(_key(event_text(ev)))
    if mat is None or fids is None or vec is None or mat.shape[1] != vec.shape[0]:
        return []
    existing = {f["factor"] for f in ev.get("factors") or []}
    scores = _safe_matmul(vec, mat.T)
    std = float(scores.std())
    if std < 1e-6:
        return []
    mean = float(scores.mean())
    out: list[dict] = []
    for i in scores.argsort()[::-1]:
        fid = fids[int(i)]
        if fid in existing:
            continue
        sim = float(scores[i])
        z = (sim - mean) / std
        if sim < min_sim or z < min_z:
            break
        out.append({
            "factor": fid,
            "label": FACTORS[fid]["short"],
            "hits": 1,
            "direction": 0.0,
            "rationale": "близость по смыслу BGE-M3",
            "matched": ["BGE-M3"],
            "in_title": True,
            "in_focus": True,
            "strength": round(min(0.72, 0.35 + 0.45 * sim), 2),
            "by_embedding": True,
            "sim": round(sim, 3),
        })
        if len(out) >= top_k:
            break
    return out


def enrich_events_semantic(events: list[dict]) -> int:
    """Обогащает карточки событий предрассчитанными топ-5 ОКВЭД (`semantic_okveds`) и факторами BGE-M3."""
    updated = 0
    for ev in events:
        if ev.get("_semantic_enriched"):
            continue
        vec = _event_vecs.get(_key(event_text(ev)))
        if vec is None:
            continue
        okveds = top_okveds_for_event(ev)
        ev["semantic_okveds"] = okveds
        extra_factors = semantic_factors_for_event(ev)
        if extra_factors:
            existing = list(ev.get("factors") or [])
            have = {f["factor"] for f in existing}
            for ef in extra_factors:
                if ef["factor"] not in have:
                    existing.append(ef)
            ev["factors"] = existing
        ev["_semantic_enriched"] = True
        updated += 1
    return updated


# --------------------------------------------------------------------------- #
# Близость
# --------------------------------------------------------------------------- #
def _lexical(profile: str, events: list[dict]) -> dict[str, float]:
    docs = [Counter(_tokens(event_text(e))) for e in events]
    q = Counter(_tokens(profile))
    n = len(docs) + 1
    df: Counter = Counter()
    for d in docs + [q]:
        df.update(d.keys())
    idf = {t: math.log(1 + n / (1 + c)) for t, c in df.items()}

    def vec(c: Counter) -> dict:
        return {t: (1 + math.log(v)) * idf[t] for t, v in c.items()}

    qv = vec(q)
    qn = math.sqrt(sum(x * x for x in qv.values())) or 1.0
    out = {}
    for e, d in zip(events, docs):
        dv = vec(d)
        dn = math.sqrt(sum(x * x for x in dv.values())) or 1.0
        out[e["id"]] = sum(w * dv.get(t, 0.0) for t, w in qv.items()) / (qn * dn)
    return out


_bg = {"busy": False}


def _encode_missing_async(events: list[dict]) -> None:
    """Досчитать векторы новых новостей и их ОКВЭД/факторную разметку в фоне (одна задача за раз)."""
    with _lock:
        if _bg["busy"]:
            return
        _bg["busy"] = True

    def run():
        try:
            _ensure_okved_matrix()
            _ensure_factor_matrix()
            added = _ensure_event_vecs(events)
            enrich_events_semantic(events)
            if added > 0:
                from .news_service import recluster
                recluster()
        finally:
            _bg["busy"] = False
    threading.Thread(target=run, daemon=True).start()


def similarities(ctx: dict, events: list[dict]) -> tuple[dict[str, float], str]:
    """{id события: близость к профилю компании} и режим расчёта."""
    profile = profile_text(ctx)
    if _state["embedder"] == "ready":
        missing = [e for e in events if _key(event_text(e)) not in _event_vecs]
        if missing:
            _encode_missing_async(missing)
            return _lexical(profile, events), "lexical"
        enrich_events_semantic(events)
        pk = _key(profile)
        if pk not in _company_vecs:
            v = _encode([profile])
            if v is not None:
                _company_vecs[pk] = v[0]
        if pk in _company_vecs:
            cv = _company_vecs[pk]
            return {e["id"]: float(_safe_matmul(_event_vecs[_key(event_text(e))], cv)) for e in events}, "embeddings"
    return _lexical(profile, events), "lexical"


def standardize(sims: dict[str, float]) -> dict[str, dict]:
    """Близость → отклонение от среднего по пулу (z) и перцентиль."""
    vals = np.array(list(sims.values()), dtype=float)
    if len(vals) < MIN_POOL or float(vals.std()) < 1e-9:
        return {}
    mean, std = float(vals.mean()), float(vals.std())
    ordered = np.sort(vals)
    left = ordered.searchsorted(vals, side="left")
    right = ordered.searchsorted(vals, side="right")
    order = (left + right - 1) / (2 * (len(vals) - 1))
    return {k: {"sim": s, "z": (s - mean) / std, "pct": float(p)}
            for (k, s), p in zip(sims.items(), order)}
