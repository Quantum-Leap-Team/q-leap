"""Новости: классификация событий, очистка текста, даты вступления в силу, разбор RSS, источники, статьи."""

import unittest

import helpers

helpers.setup_env()

from backend.src.core.context import build_context
from backend.src.core.data import get_store
from backend.src.core.events import classify
from backend.src.core.news_service import add_user_event
from backend.src.core.ranking import rank_events


class EventTests(unittest.TestCase):
    def test_key_rate_hold(self):
        ev = classify("Банк России сохранил ключевую ставку на уровне 14%", "Риторика стала жестче.")
        f = next(f for f in ev["factors"] if f["factor"] == "key_rate")
        self.assertGreater(f["direction"], 0)

    def test_unrelated_news_has_no_factors_and_zero_relevance(self):
        ev = classify("Мирожский монастырь открылся после реставрации", "")
        self.assertFalse(ev["factors"])
        uid = get_store().profiles.index[0]
        self.assertEqual(rank_events(build_context(uid), [ev])[0]["relevance"], 0)

    def test_abbreviations_match_whole_words_only(self):
        photo = classify("Первый снимок Земли из космоса", "Фотография сделана в 1946 году, плёнка пережила падение ракеты.")
        self.assertEqual(photo["factors"], [])  # «ФОТ» не находится в «фотографии»
        speaker = classify("Спикер Госдумы выступил на форуме", "Опекуны детей получат новые права.")
        self.assertEqual(speaker["factors"], [])  # ни «СПИК», ни «ОПЕК»
        self.assertIn("labor", {f["factor"] for f in classify("Компании увеличили ФОТ на 15%", "")["factors"]})
        self.assertIn("tax_burden", {f["factor"] for f in classify("Ставку НДС повысят до 22%", "")["factors"]})

    def test_common_words_are_not_business_signals(self):
        # каждое — найденное на реальных новостях ложное срабатывание словаря
        for text in ("Выручка выросла по сравнению с аналогичным периодом",  # «налог» в «аналог»
                     "Школы перевели на дистант в связи с угрозой атаки",       # «связи» — не телеком
                     "Возбуждено уголовное дело",                              # «угол» — не уголь
                     "МВД предупредило о мошенничестве при оформлении загранпаспортов",  # «порт»
                     "Чернышенко: спорт — основа международного сотрудничества",
                     "Главной темой форума стали российско-американские отношения",  # «стали» — глагол
                     "МВФ может предоставить Украине 35 миллиардов долларов",  # сумма, а не курс
                     "Сборная России выиграла матч", "Спортсменка взяла золотую медаль",
                     "Он хотел уехать в отпуск", "Завтра в Москве облачно", "Ситуация складывается непросто",
                     "Совет директоров компании рекомендовал дивиденды", "Компания выпустила бюджетный смартфон",
                     "Сахарный диабет: новые методы лечения", "Контейнер для мусора поставили во дворе"):
            ev = classify(text, "")
            self.assertEqual((ev["factors"], ev["sectors"], ev["okved_prefixes"]), ([], [], []), text)

    def test_important_terms_are_recognised(self):
        cases = {"МРОТ проиндексируют на 20%": "labor", "Ставка RUONIA снизилась": "key_rate",
                 "Банк России по итогам заседания совета директоров сохранил ставку": "key_rate",
                 "Банк России повысил макропруденциальные надбавки": "fin_regulation",
                 "Страховые взносы для МСП вырастут": "tax_burden", "Минфин изменил демпфер для нефтяников": "oil_gas",
                 "ФНБ профинансирует проект": "budget", "SWIFT отключил банк": "sanctions",
                 "США отозвали генеральную лицензию на сделки": "sanctions", "Засуха уничтожила урожай": "agri",
                 "Пошлина на стальной прокат": "metals", "Цены на золото обновили рекорд": "gold",
                 "Рубль ослаб на торгах": "fx_rub",
                 "Хакеры украли данные во время кибератаки": "cyber_risk",
                 "Минцифры продлило льготы для ИТ-компаний": "digital",
                 "Обязательная маркировка товаров Честный ЗНАК расширена": "compliance_legal"}
        for text, factor in cases.items():
            self.assertIn(factor, {f["factor"] for f in classify(text, "")["factors"]}, text)
        self.assertNotIn("tariffs", {f["factor"] for f in classify("Тарифы на импорт из Китая", "")["factors"]})
        self.assertNotIn("import_costs", {f["factor"] for f in classify("Импортозамещение в станкостроении", "")["factors"]})
        self.assertEqual(classify("Порт Усть-Луга нарастил перевалку", "")["sectors"], ["H"])

    def test_direction_words(self):
        tax = next(f for f in classify("Утильсбор на грузовики вырастет", "")["factors"] if f["factor"] == "tax_burden")
        self.assertEqual(tax["direction"], 1.0)
        infl = next(f for f in classify("Инфляция замедлилась, как минимум, до 6%", "")["factors"] if f["factor"] == "inflation")
        self.assertEqual(infl["direction"], -1.0)  # «как минимум» — не «минимум»

    def test_fx_direction(self):
        ev = classify("Рубль ослаб до 98 за доллар", "")
        f = next(f for f in ev["factors"] if f["factor"] == "fx_rub")
        self.assertEqual(f["direction"], 1.0)

    def test_unseen_event(self):
        ev = add_user_event("Минфин предложил повысить НДПИ для угольных компаний на 10% с 2027 года.")
        self.assertIn("tax_burden", [f["factor"] for f in ev["factors"]])

    def test_private_corporate_bond_and_court_subsidy_do_not_trigger_macro(self):
        bond = classify("ГК «Цифровые привычки» объявляет о планируемом дебютном размещении 3-летних облигаций объемом 500 млн руб.", "")
        self.assertNotIn("bond_market", {f["factor"] for f in bond["factors"]})

        refining = classify("Маржа уходит в бюджет: доходность нефтепереработки может упасть на 22%", "")
        self.assertNotIn("bond_market", {f["factor"] for f in refining["factors"]})

        ofz = classify("Минфин разместил ОФЗ на 100 млрд руб. на долговом рынке", "")
        self.assertIn("bond_market", {f["factor"] for f in ofz["factors"]})

        subsidy = classify("Суд разрешил Сарапульскому электрогенераторному заводу получить субсидию", "")
        self.assertNotIn("budget", {f["factor"] for f in subsidy["factors"]})

        scrap = classify("В России десятикратно увеличат штрафы за нарушение правил обращения с металлоломом", "")
        self.assertNotIn("metals", {f["factor"] for f in scrap["factors"]})

    def test_global_org_news_without_russia_is_filtered_for_domestic_companies(self):
        uid = get_store().profiles.index[0]
        ctx = build_context(uid)
        for title in (
            "ООН предупредила об обострении продовольственного кризиса в ближайшие полгода",
            "Политолог: ЕС может перестать выделять деньги на зарплаты и пенсии",
            "Бундестаг одобрил проект бюджета на 2027 год с рекордными расходами на оборону",
            "Британские нефтяники вновь объявили забастовку из-за низкой зарплаты",
        ):
            ev = classify(title, "")
            self.assertTrue(ev["ranking_evidence"]["global_non_domestic"], title)
            self.assertEqual(rank_events(ctx, [ev])[0]["relevance"], 0, title)


class ArticleTests(unittest.TestCase):
    def test_llm_summary_drops_unsupported_numbers(self):
        from backend.src.agent import article_summary
        from backend.src.core import article

        text = ("Правительство повысило экспортную пошлину на стальной прокат до 7% с 1 декабря. "
                "Дополнительная нагрузка на металлургов составит около 40 млрд руб. в год. " * 5)
        orig = article.fetch_full_text
        article.fetch_full_text = lambda url, **kw: {"text": text}

        class Fake:
            available = True

            def json_call(self, *a, **kw):
                return {"summary": "Пошлина на прокат повышена до 7% с 1 декабря.",
                        "key_facts": [{"text": "Нагрузка составит 40 млрд руб. в год"},
                                      {"text": "Экспорт упадёт на 25%"}]}, {"model": "fake"}
        try:
            res = article_summary.summarize_event(
                {"id": "ev_art_test", "title": "Пошлина на прокат", "link": "https://example.com/a"},
                llm=Fake(), use_cache=False)
        finally:
            article.fetch_full_text = orig
        self.assertEqual(res["method"], "llm")
        self.assertEqual(res["dropped_facts"], 1)
        self.assertEqual([f["text"] for f in res["key_facts"]], ["Нагрузка составит 40 млрд руб. в год"])
        self.assertTrue(res["full_text_loaded"])

    def test_url_detection_and_ssrf_guard(self):
        from backend.src.core.article import _safe_host, is_url
        self.assertTrue(is_url("https://example.com/news/1"))
        self.assertFalse(is_url("Курс юаня вырос"))
        with self.assertRaises(ValueError):
            _safe_host("http://127.0.0.1/admin")


class TextCleanupTests(unittest.TestCase):
    def test_html_entities_and_duplicate_facts(self):
        from backend.src.agent.insight_agent import dedupe_facts
        ev = classify("Агентство &laquo;Синьхуа&raquo; сообщило", "Лидер уехал &amp;quot;по мосту&amp;quot;")
        self.assertIn("«Синьхуа»", ev["title"])
        self.assertNotIn("&", ev["summary"])
        title = "Ким Чен Ын уехал в КНДР из Китая по новому мосту"
        facts = [{"text": "Ким Чен Ын уехал в КНДР из Китая по новому мосту."},
                 {"text": "Мост через реку Ялуцзян открыт для движения в 2026 году, строительство заняло 12 лет."},
                 {"text": "Мост через реку Ялуцзян открыт для движения в 2026 году."}]
        out = dedupe_facts(facts, [title])
        self.assertEqual(len(out), 1)
        self.assertIn("12 лет", out[0]["text"])


class SourcesTests(unittest.TestCase):
    def test_every_feed_has_trust_and_official_is_not_noise(self):
        from backend.src.core.news_service import _trust, is_noise
        from backend.src.news.rss_parser import RSS_FEEDS
        self.assertTrue(all(c["trust"] in ("official", "agency", "media") for c in RSS_FEEDS.values()))
        self.assertEqual(_trust({"kind": "rss", "source": "cbr_press"}), "official")
        self.assertEqual(_trust({"kind": "rss", "source": "tass"}), "agency")
        empty = {"factors": [], "sectors": [], "okved_prefixes": []}
        self.assertFalse(is_noise({**empty, "trust": "official"}))
        self.assertTrue(is_noise({**empty, "trust": "media"}))

    def test_strict_official_feed_goes_to_noise_without_signal(self):
        from backend.src.core.news_service import is_noise
        empty = {"factors": [], "sectors": [], "okved_prefixes": [], "trust": "official"}
        self.assertFalse(is_noise({**empty, "source": "cbr_press"}))
        self.assertTrue(is_noise({**empty, "source": "kremlin"}))
        self.assertFalse(is_noise({**empty, "source": "kremlin", "sectors": ["C"]}))

    def test_disabled_feeds_explain_why(self):
        from backend.src.news.rss_parser import RSS_FEEDS
        off = [sid for sid, c in RSS_FEEDS.items() if c.get("enabled") is False and not c.get("off_reason")]
        self.assertEqual(off, [])

    def test_ministry_feeds_enabled_with_official_government_rss(self):
        from backend.src.core.dedup import OFFICIAL
        from backend.src.news.rss_parser import RSS_FEEDS, feed_enabled
        for sid in ("minfin_news", "economy", "minpromtorg", "mcx", "fas", "rosstat"):
            cfg = RSS_FEEDS[sid]
            self.assertTrue(feed_enabled(sid), sid)
            self.assertEqual(cfg["trust"], "official", sid)
            urls = [cfg["url"]] + list(cfg.get("alt", []))
            self.assertTrue(any(u.startswith("http://government.ru/department/") and u.endswith("/events/rss/") for u in urls), sid)
            self.assertTrue(any(sid.startswith(o) for o in OFFICIAL), sid)


class EffectiveDatesTests(unittest.TestCase):
    def test_dates_with_trigger_only(self):
        from backend.src.core.dates import effective_dates as f
        self.assertEqual(f("Закон вступит в силу с 1 января 2027 года.", "2026-10-20"), ["2027-01-01"])
        self.assertEqual(f("Заседание ЦБ 23 октября.", "2026-10-20"), [])
        self.assertEqual(f("Курс превысил 12,5 рубля с 1 мая — данные биржи.", "2026-10-20"), [])
        self.assertEqual(f("Новые требования вступают в силу 01.09.2026.", "2026-10-20"), [])  # в прошлом

    def test_weak_candidates_wait_for_confirmation(self):
        """Гибрид (задача #37): слабые «с даты» не попадают в календарь без подтверждения семантикой/LLM."""
        from unittest import mock

        from backend.src.core import dates
        for text, iso in [("Пошлины будут введены с 1 декабря.", "2026-12-01"),
                          ("РЖД с января повышает тарифы на 9%", "2027-01-01")]:
            with mock.patch.object(dates, "_sim_ready", return_value=False):
                self.assertEqual(dates.extract_effective(text, "2026-10-20"), ([], [iso]))  # ушла на верификацию
            with mock.patch.object(dates, "_sim_ready", return_value=True), \
                    mock.patch.object(dates, "_cosine", return_value=dates.SIM_HI + 0.01):
                self.assertEqual(dates.effective_dates(text, "2026-10-20"), [iso])  # семантика подтвердила
            with mock.patch.object(dates, "_sim_ready", return_value=True), \
                    mock.patch.object(dates, "_cosine", return_value=dates.SIM_LO - 0.01):
                self.assertEqual(dates.effective_dates(text, "2026-10-20"), [])    # семантика отклонила


NPA_RSS = """<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Правовые нормативные акты</title>
<item><guid isPermaLink="false">172915</guid><link>https://regulation.gov.ru/projects/172915</link>
<author>dev@example.gov.ru</author><title>О внесении изменений в часть вторую
Налогового кодекса Российской Федерации</title>
<description>ID проекта: 02/04/11-26/00172915
Дата создания: 7 November 2026
Разработчик: "Иванов Иван Иванович"
Процедура: "Оценка регулирующего воздействия"
Вид: "Проект федерального закона"</description></item></channel></rss>""".encode()


class FeedParsingTests(unittest.TestCase):
    def test_npa_feed_date_title_and_no_developer_name(self):
        from unittest import mock
        from backend.src.news import rss_parser as rp
        resp = mock.Mock(status_code=200, content=NPA_RSS)
        with mock.patch("requests.get", return_value=resp), mock.patch("builtins.print"):
            [item] = rp.parse_one_feed("regulation", rp.RSS_FEEDS["regulation"])
        self.assertEqual(item.title, "О внесении изменений в часть вторую Налогового кодекса Российской Федерации")
        self.assertEqual(item.published, "2026-11-07T00:00:00")
        self.assertNotIn("Иванов", item.summary)
        self.assertNotIn("ID проекта", item.summary)
        self.assertIn("Проект федерального закона", item.summary)

    def test_truncated_feed_keeps_whole_items(self):
        from backend.src.news.rss_parser import _parse_feed
        raw = ("<?xml version='1.0' encoding='utf-8'?><rss version='2.0'><channel><title>t</title>"
               "<item><title>Первая</title><link>https://a.ru/1</link></item>"
               "<item><title>Вторая</title><link>https://a.ru/2</link></item>"
               "<item><title>Оборва").encode("utf-8")
        self.assertEqual([e.title for e in _parse_feed(raw).entries], ["Первая", "Вторая"])

    def test_parse_one_feed_falls_back_to_alt_url(self):
        from unittest import mock
        from backend.src.news import rss_parser as rp
        ok_xml = (b"<?xml version='1.0' encoding='utf-8'?><rss version='2.0'><channel>"
                  b"<item><title>\xd0\xa0\xd0\xb5\xd1\x88\xd0\xb5\xd0\xbd\xd0\xb8\xd0\xb5</title>"
                  b"<link>http://government.ru/news/1/</link><description>\xd0\xa2\xd0\xb5\xd0\xba\xd1\x81\xd1\x82</description></item>"
                  b"</channel></rss>")
        responses = [mock.Mock(status_code=403, content=b"Forbidden"), mock.Mock(status_code=200, content=ok_xml)]
        with mock.patch("requests.get", side_effect=responses), mock.patch("builtins.print"):
            items = rp.parse_one_feed("minpromtorg", rp.RSS_FEEDS["minpromtorg"])
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].source_id, "minpromtorg")
        self.assertTrue(rp.FEED_HEALTH["minpromtorg"]["ok"])
        self.assertNotIn("error", rp.FEED_HEALTH["minpromtorg"])

    def test_transient_errors_retry_then_use_published_fallback(self):
        from unittest import mock
        import requests
        from backend.src.news import rss_parser as rp

        cfg = rp.RSS_FEEDS["cnews"]
        failed = mock.Mock(status_code=503, headers={})
        success = mock.Mock(status_code=200, content=NPA_RSS)
        with mock.patch("requests.get", side_effect=[requests.Timeout(), failed, success]) as get, \
                mock.patch.object(rp.time, "sleep") as delay, mock.patch("builtins.print"):
            items = rp.parse_one_feed("cnews", cfg)
        self.assertEqual(len(items), 1)
        self.assertEqual([call.args[0] for call in get.call_args_list], [cfg["url"], cfg["url"], cfg["alt"][0]])
        delay.assert_called_once_with(1)
        self.assertTrue(rp.FEED_HEALTH["cnews"]["fallback"])

    def test_http_restrictions_do_not_retry_same_host(self):
        from unittest import mock
        from backend.src.news import rss_parser as rp

        for status, headers in [(403, {}), (429, {"Retry-After": "120"}), (503, {"Retry-After": "120"})]:
            with self.subTest(status=status), \
                    mock.patch("requests.get", return_value=mock.Mock(status_code=status, headers=headers)) as get, \
                    mock.patch("builtins.print"):
                self.assertEqual(rp.parse_one_feed("ria", rp.RSS_FEEDS["ria"]), [])
                get.assert_called_once()
                self.assertEqual(rp.FEED_HEALTH["ria"]["error"], f"HTTP {status}")

    def test_failed_poll_keeps_cached_feed_and_last_success_in_health(self):
        import json
        import tempfile
        from pathlib import Path
        from unittest import mock
        from backend.src.news import rss_parser as rp

        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            health_path = base / "feed_health.json"
            good = mock.Mock(status_code=200, content=NPA_RSS)
            unavailable = mock.Mock(status_code=403, headers={})
            with mock.patch.multiple(rp, NEWS_CACHE_DIR=base, FEED_HEALTH_FILE=health_path,
                                     NEWS_ARCHIVE=base / "archive.jsonl", FEED_HEALTH={}), \
                    mock.patch("requests.get", side_effect=[good, unavailable]), mock.patch("builtins.print"):
                rp.fetch_all_feeds(["regulation"])
                before = json.loads(health_path.read_text())["regulation"]
                cache = (base / "feed_regulation.json").read_bytes()
                self.assertEqual(rp.fetch_all_feeds(["regulation"]), [])
                after = json.loads(health_path.read_text())["regulation"]
                self.assertEqual((base / "feed_regulation.json").read_bytes(), cache)
            self.assertFalse(after["ok"])
            self.assertEqual(after["error"], "HTTP 403")
            self.assertEqual(after["last_success_at"], before["last_success_at"])
            self.assertEqual(after["latest_published"], "2026-11-07T00:00:00")


class DeduplicationTests(unittest.TestCase):
    @staticmethod
    def cards(*titles):
        return [{"id": f"e{i}", "title": t, "kind": "rss", "source": "rbc_news", "published": "2026-10-23T10:00:00",
                 "factors": [{"factor": "key_rate"}], "numbers": []} for i, t in enumerate(titles)]

    def test_same_story_from_two_sources_is_merged(self):
        from backend.src.core.dedup import cluster
        cs = self.cards("ЦБ сохранил ключевую ставку на уровне 14%", "Банк России сохранил ключевую ставку на уровне 14%")
        cluster(cs)
        self.assertEqual(cs[1].get("duplicate_of"), "e0")

    def test_sovfed_and_sf_abbreviations_merge_as_duplicates(self):
        from backend.src.core.dedup import cluster
        cs = self.cards(
            "Совфед одобрил повышение лимита страхования по долгосрочным вкладам",
            "СФ одобрил повышение лимита страхования по долгосрочным вкладам",
        )
        cluster(cs)
        self.assertEqual(cs[1].get("duplicate_of"), "e0")

    def test_different_numbers_or_negation_are_not_merged(self):
        from backend.src.core.dedup import cluster
        cs = self.cards("ЦБ снизил ключевую ставку до 16%", "ЦБ снизил ключевую ставку до 15%",
                        "Минфин повысил пошлины на зерно", "Минфин не повысил пошлины на зерно")
        cluster(cs)
        self.assertFalse(any(c.get("duplicate_of") for c in cs))

    def test_tracking_urls_are_merged_but_article_ids_and_metrics_are_preserved(self):
        from backend.src.core.dedup import cluster, find_duplicate

        first, repost, independent = self.cards("Минфин представил проект бюджета",
                                                 "Кабмин обсудил расходы следующего года",
                                                 "Комитет утвердил текст законопроекта")
        first["link"] = "https://example.org/news?id=31&utm_source=rss"
        repost["link"] = "https://example.org/news/?utm_medium=feed&id=31#content"
        independent["link"] = "https://example.org/news?id=32"
        self.assertIs(find_duplicate(repost, [first]), first)
        cluster([first, repost, independent])
        self.assertEqual(repost["duplicate_of"], first["id"])
        self.assertNotIn("duplicate_of", independent)

        first, changed = self.cards("ЦБ снизил ключевую ставку с 18% до 16%",
                                    "ЦБ снизил ключевую ставку с 17% до 16%")
        cluster([first, changed])
        self.assertNotIn("duplicate_of", changed)

    def test_common_market_page_is_not_an_article_identity(self):
        from backend.src.core.dedup import cluster

        first, second = self.cards("Оборот торговли облигациями", "Рынок фьючерсов закрылся ростом")
        for card in (first, second):
            card.update(kind="market", link="https://example.org/data/market")
        cluster([first, second])
        self.assertNotIn("duplicate_of", second)

    def test_paraphrase_is_merged_only_with_close_vectors(self):
        import numpy as np
        from backend.src.core import semantic
        from backend.src.core.dedup import cluster
        cs = self.cards("ЦБ сохранил ключевую ставку на прежнем уровне", "Банк России оставил ключевую ставку неизменной")
        cluster(cs)
        self.assertIsNone(cs[1].get("duplicate_of"))  # слов общих мало, векторов нет — не склеиваем
        keys = [semantic._key(semantic.event_text(c)) for c in cs]
        try:
            semantic._event_vecs.update({keys[0]: np.array([1.0, 0.1]), keys[1]: np.array([1.0, 0.12])})
            cluster(cs)
            self.assertEqual(cs[1].get("duplicate_of"), "e0")
            semantic._event_vecs[keys[1]] = np.array([0.2, 1.0])  # смысл разный
            cluster(cs)
            self.assertIsNone(cs[1].get("duplicate_of"))
        finally:
            for k in keys:
                semantic._event_vecs.pop(k, None)

    def test_pure_semantic_paraphrase_merges_without_shared_title_words_unless_conflicting(self):
        import numpy as np
        from backend.src.core import semantic
        from backend.src.core.dedup import cluster

        # Полностью перефразированные заголовки без пересечения основ (Жаккар = 0), но один фактор и косинус >= 0.94
        cs = self.cards("Регулятор ужесточил денежно-кредитную политику", "Стоимость заимствований в экономике выросла")
        cluster(cs)
        self.assertIsNone(cs[1].get("duplicate_of"))
        keys = [semantic._key(semantic.event_text(c)) for c in cs]
        try:
            semantic._event_vecs.update({keys[0]: np.array([1.0, 0.0]), keys[1]: np.array([0.99, 0.05])})
            cluster(cs)
            self.assertEqual(cs[1].get("duplicate_of"), "e0")

            # Разные страны не склеиваются даже при косинусе ~1.0
            cs[0]["countries"] = ["Россия"]
            cs[1]["countries"] = ["Турция"]
            cluster(cs)
            self.assertIsNone(cs[1].get("duplicate_of"))
        finally:
            for k in keys:
                semantic._event_vecs.pop(k, None)

    def test_llm_batch_dedup_verifies_borderline_pairs_and_blocks_fact_conflicts(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import numpy as np
        from backend.src.agent.triage import verify_dedup_pairs
        from backend.src.core import semantic, triage_store
        from backend.src.core.dedup import ambiguous_pairs, cluster

        # Пограничная пара в векторной «серой зоне» (0.78 <= cosine < 0.90) из разных источников
        cs = self.cards(
            "ЦБ ужесточил макропруденциальные лимиты по потребкредитам",
            "Регулятор ввёл новые ограничения для необеспеченных займов граждан",
        )
        cs[0]["source"], cs[0]["source_tag"] = "cbr_press", "ЦБ РФ"
        cs[1]["source"], cs[1]["source_tag"] = "interfax_fin", "Интерфакс"
        keys = [semantic._key(semantic.event_text(c)) for c in cs]

        class FakeLLM:
            available = True

            def __init__(self, payload):
                self.payload = payload
                self.calls = 0

            def json_call(self, *args, **kwargs):
                self.calls += 1
                return self.payload, {}

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            with patch.object(triage_store, "DIR", tmp_dir), \
                 patch.object(triage_store, "DEDUP_FILE", tmp_dir / "dedup_pairs.json"), \
                 patch("backend.src.core.news_service.recluster", return_value=1) as recluster_mock:
                triage_store.reset_memory()
                try:
                    # Векторы с косинусом ~0.85: синхронный cluster() не склеивает, но ambiguous_pairs находит кандидата
                    semantic._event_vecs.update({keys[0]: np.array([1.0, 0.0]), keys[1]: np.array([0.85, 0.5268])})
                    cluster(cs)
                    self.assertIsNone(cs[1].get("duplicate_of"))
                    cand = ambiguous_pairs(cs)
                    self.assertEqual(len(cand), 1)
                    self.assertGreaterEqual(cand[0][2]["cosine"], 0.78)
                    self.assertLess(cand[0][2]["cosine"], 0.90)

                    llm = FakeLLM({"pairs": [{"idx": 0, "same_event": True, "reason": "одно решение ЦБ по лимитам"}]})
                    confirmed = verify_dedup_pairs(cs, llm=llm)
                    self.assertEqual(confirmed, 1)
                    self.assertEqual(llm.calls, 1)
                    recluster_mock.assert_called_once()

                    # Повторно эта пара в батч к LLM уже не попадает, а cluster() склеивает её за O(1) из кеша
                    self.assertEqual(ambiguous_pairs(cs), [])
                    cluster(cs)
                    self.assertEqual(cs[1].get("duplicate_of"), "e0")

                    # Защита от галлюцинации: если числа конфликтуют, даже ответ same_event=True отклоняется
                    triage_store.reset_memory()
                    conflict_pair = self.cards(
                        "ЦБ снизил ключевую ставку до 16%",
                        "Регулятор опустил ключевую ставку до 15%",
                    )
                    conflict_pair[0]["source"] = "cbr_press"
                    conflict_pair[1]["source"] = "rbc_news"
                    # Напрямую проверим защиту в verify_dedup_pairs, если пара попала в батч
                    with patch("backend.src.agent.triage.ambiguous_pairs", return_value=[(conflict_pair[1], conflict_pair[0], {"cosine": 0.86})]):
                        bad_confirmed = verify_dedup_pairs(conflict_pair, llm=FakeLLM(
                            {"pairs": [{"idx": 0, "same_event": True, "reason": "ошибочный ответ модели"}]}
                        ))
                    self.assertEqual(bad_confirmed, 0)
                    cluster(conflict_pair)
                    self.assertIsNone(conflict_pair[1].get("duplicate_of"))
                finally:
                    triage_store.reset_memory()
                    for k in keys:
                        semantic._event_vecs.pop(k, None)

    def test_semantic_warm_triggers_recluster_when_new_vectors_added(self):
        from unittest.mock import patch
        import numpy as np
        from backend.src.core import semantic

        cs = self.cards("ЦБ сохранил ключевую ставку", "Регулятор оставил ставку без изменений")
        keys = [semantic._key(semantic.event_text(c)) for c in cs]
        prev_enabled = semantic.ENABLED
        prev_state = semantic._state["embedder"]
        try:
            for k in keys:
                semantic._event_vecs.pop(k, None)
            semantic.ENABLED = True
            semantic._state["embedder"] = "idle"
            fake_vecs = lambda texts: np.ones((len(texts), 4), dtype=np.float32)
            with patch.object(semantic, "_encode", side_effect=fake_vecs), \
                 patch("backend.src.core.news_service.recluster", return_value=1) as recluster_mock:
                semantic.warm(cs)
                recluster_mock.assert_called_once()
        finally:
            semantic.ENABLED = prev_enabled
            semantic._state["embedder"] = prev_state
            for k in keys:
                semantic._event_vecs.pop(k, None)
