import React, { useEffect, useState } from "react";
import { api } from "../api/client";
import type { AssistResponse, SearchCorpusResponse } from "../types/api";
import {
  fmtDateTime,
  isoNow,
  plural,
  safeUrl,
  short,
  unent,
} from "../utils/format";
import { useAppStore } from "../store/useAppStore";
import { AiDisclaimer } from "../components/Widgets/Badges";
import {
  ChatAnswerBlock,
  ChatLogEntry,
  loadCompanyChatLog,
  saveCompanyChatLog,
} from "../components/Modals/FloatingChatAndTour";

const EXAMPLES = [
  "Как ключевая ставка влияет на нашу компанию?",
  "Какие риски для импортёров из Китая?",
  "Что банк ожидает по инфляции?",
];

function highlightText(text: string | undefined, query: string): React.ReactNode {
  const raw = unent(text);
  const words = Array.from(
    new Set(
      String(query || "")
        .toLowerCase()
        .match(/[а-яёa-z0-9]{3,}/g) || []
    )
  ).map((w) => w.slice(0, Math.max(4, w.length - 2)));

  if (!words.length) return raw;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`((?:${escaped.join("|")})[а-яёa-z0-9]*)`, "gi");
  const parts = raw.split(re);
  return parts.map((p, i) =>
    re.test(p) ? <mark key={i}>{p}</mark> : <React.Fragment key={i}>{p}</React.Fragment>
  );
}

function loadFindHistory(): string[] {
  try {
    return JSON.parse(localStorage.getItem("qleap.findHist") || "[]");
  } catch {
    return [];
  }
}

export const SearchPage: React.FC = () => {
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);

  const [mode, setMode] = useState<"find" | "ask">("find");
  const [findQ, setFindQ] = useState("");
  const [findKind, setFindKind] = useState<"all" | "news" | "bank">("all");
  const [findHist, setFindHist] = useState<string[]>(loadFindHistory);
  const [findLoading, setFindLoading] = useState(false);
  const [findError, setFindError] = useState("");
  const [findResult, setFindResult] = useState<SearchCorpusResponse | null>(
    null
  );

  const [askQ, setAskQ] = useState("");
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState("");
  const [chatLog, setChatLog] = useState<ChatLogEntry[]>([]);
  const [openLatest, setOpenLatest] = useState(false);

  useEffect(() => {
    setChatLog(loadCompanyChatLog(companyId));
  }, [companyId, mode]);

  const runFind = async (queryText = findQ, kindVal = findKind) => {
    const q = queryText.trim();
    setFindQ(q);
    if (q.length < 2) {
      setFindResult(null);
      return;
    }
    const nextHist = [q, ...findHist.filter((x) => x !== q)].slice(0, 8);
    setFindHist(nextHist);
    try {
      localStorage.setItem("qleap.findHist", JSON.stringify(nextHist));
    } catch {
      // ignore
    }

    setFindLoading(true);
    setFindError("");
    try {
      const r = await api<SearchCorpusResponse>(
        `/api/v2/search?q=${encodeURIComponent(q)}&kind=${kindVal}&demo=${demo}`
      );
      setFindResult(r);
    } catch (e) {
      setFindError((e as Error).message);
    } finally {
      setFindLoading(false);
    }
  };

  const runAsk = async (questionText = askQ) => {
    const q = questionText.trim();
    if (q.length < 5) return;
    setAskLoading(true);
    setAskError("");
    try {
      const r = await api<AssistResponse>("/api/v2/assist", {
        method: "POST",
        body: { company_id: companyId, question: q, role },
      });
      const xs = loadCompanyChatLog(companyId);
      xs.push(
        { role: "user", text: q, t: isoNow() },
        { role: "ai", r, t: isoNow() }
      );
      saveCompanyChatLog(companyId, xs);
      setChatLog(xs);
      setAskQ("");
      setOpenLatest(true);
    } catch (e) {
      setAskError((e as Error).message);
    } finally {
      setAskLoading(false);
    }
  };

  // Build QA pairs for history
  const qaPairs: Array<[ChatLogEntry, ChatLogEntry | null]> = [];
  chatLog.forEach((m, i) => {
    if (m.role === "user") {
      const next =
        chatLog[i + 1] && chatLog[i + 1].role !== "user"
          ? chatLog[i + 1]
          : null;
      qaPairs.push([m, next]);
    }
  });
  const reversedPairs = qaPairs.slice().reverse();

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Поиск и вопросы</h1>
          <p>
            Ищите по новостям и аналитике банка или задайте вопрос о вашей
            компании: ответ приходит со ссылками на источники.
          </p>
        </div>
      </div>

      <div className="toolbar">
        <div className="seg" role="tablist">
          <button
            type="button"
            className={`seg__btn ${mode === "find" ? "is-on" : ""}`}
            onClick={() => setMode("find")}
          >
            Найти
          </button>
          <button
            type="button"
            className={`seg__btn ${mode === "ask" ? "is-on" : ""}`}
            onClick={() => setMode("ask")}
          >
            Спросить про мою компанию
          </button>
        </div>
      </div>

      {mode === "find" ? (
        <>
          <form
            className="searchbar"
            onSubmit={(e) => {
              e.preventDefault();
              runFind();
            }}
          >
            <input
              className="alfa-input"
              placeholder="Например: ключевая ставка, пошлины на импорт, юань"
              aria-label="Запрос"
              value={findQ}
              onChange={(e) => setFindQ(e.target.value)}
            />
            <button className="btn" type="submit">
              Найти
            </button>
          </form>

          <div
            className="filters"
            role="group"
            style={{ marginBottom: 12 }}
          >
            {(
              [
                ["all", "Всё"],
                ["news", "Новости"],
                ["bank", "Аналитика банка"],
              ] as const
            ).map(([k, v]) => (
              <button
                key={k}
                type="button"
                className={`filter ${findKind === k ? "is-on" : ""}`}
                onClick={() => {
                  setFindKind(k);
                  if (findQ.trim().length >= 2) runFind(findQ, k);
                }}
              >
                {v}
              </button>
            ))}
          </div>

          {findHist.length > 0 && (
            <div className="find-hist">
              <span className="small muted">Недавние запросы:</span>
              {findHist.map((x) => (
                <button
                  key={x}
                  className="filter"
                  type="button"
                  onClick={() => runFind(x, findKind)}
                >
                  {short(x, 40)}
                </button>
              ))}
              <button
                className="btn btn--text small"
                type="button"
                onClick={() => {
                  setFindHist([]);
                  try {
                    localStorage.setItem("qleap.findHist", "[]");
                  } catch {
                    // ignore
                  }
                }}
              >
                Очистить
              </button>
            </div>
          )}

          {findLoading ? (
            <div>
              <div className="skeleton-row" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </div>
          ) : findError ? (
            <div className="state state--error" role="alert">
              <h3>Не удалось загрузить данные</h3>
              <p>{findError}</p>
              <button
                className="btn"
                type="button"
                onClick={() => runFind()}
              >
                Повторить
              </button>
            </div>
          ) : !findResult ? (
            <div className="state">
              <h3>Введите запрос</h3>
              <p>
                Минимум два символа. Поиск идёт по новостям и отчётам Центра
                макроэкономических исследований банка.
              </p>
            </div>
          ) : findResult.news.length === 0 && findResult.bank.length === 0 ? (
            <div className="state">
              <h3>Ничего не найдено</h3>
              <p>
                По запросу «{findQ}» совпадений нет. Попробуйте другие слова.
              </p>
            </div>
          ) : (
            <div>
              <div className="small muted" style={{ marginBottom: 8 }}>
                Найдено: {findResult.news.length}{" "}
                {plural(
                  findResult.news.length,
                  "новость",
                  "новости",
                  "новостей"
                )}
                , {findResult.bank.length}{" "}
                {plural(
                  findResult.bank.length,
                  "фрагмент",
                  "фрагмента",
                  "фрагментов"
                )}{" "}
                аналитики банка
              </div>
              <div className="results">
                {findResult.news.map((x) => (
                  <article key={`n-${x.id}`} className="panel result result--news">
                    <div className="result__top">
                      <span className="origin origin--fact">Новость</span>
                      <span className="small muted">
                        {x.source || ""}
                        {x.date ? ` · ${String(x.date).slice(0, 10)}` : ""}
                      </span>
                    </div>
                    <div className="result__title">
                      <a href={`#/event/${x.id}`}>
                        {highlightText(x.title, findQ)}
                      </a>
                    </div>
                    <p className="result__snippet">
                      {highlightText(x.snippet, findQ)}
                    </p>
                    <div className="result__foot">
                      {x.link && (
                        <a
                          className="btn btn--text"
                          href={safeUrl(x.link)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          оригинал ↗
                        </a>
                      )}
                      <a
                        className="btn btn--small"
                        href={`#/event/${x.id}`}
                      >
                        Разобрать для компании
                      </a>
                    </div>
                  </article>
                ))}

                {findResult.bank.map((x, idx) => (
                  <article key={`b-${idx}`} className="panel result result--bank">
                    <div className="result__top">
                      <span className="origin origin--bank">
                        Аналитика банка
                      </span>
                      <span className="small muted">
                        {x.date ? String(x.date).slice(0, 10) : ""}
                      </span>
                      {x.stale && <span className="small bad">устарел</span>}
                    </div>
                    <div className="result__title">
                      {highlightText(x.title, findQ)}
                    </div>
                    <p className="result__snippet">
                      {highlightText(x.snippet, findQ)}
                    </p>
                    <div className="result__foot">
                      <details className="fold">
                        <summary>Показать фрагмент отчёта</summary>
                        <div className="drawer__text">
                          {highlightText(x.text || x.snippet, findQ)}
                        </div>
                      </details>
                      <span className="result__actions">
                        <button
                          className="btn btn--small"
                          type="button"
                          onClick={() => {
                            const q = `Что означает отчёт банка «${unent(
                              x.title
                            )}» для нашей компании и что нам стоит сделать?`;
                            setMode("ask");
                            setAskQ(q);
                            runAsk(q);
                          }}
                        >
                          Что это значит для моей компании
                        </button>
                        <button
                          className="btn btn--ghost btn--small"
                          type="button"
                          onClick={() => {
                            setFindKind("news");
                            runFind(unent(x.title), "news");
                          }}
                        >
                          Связанные новости
                        </button>
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <form
            className="searchbar"
            onSubmit={(e) => {
              e.preventDefault();
              runAsk();
            }}
          >
            <textarea
              className="alfa-input"
              rows={2}
              placeholder={`Задайте вопрос о влиянии событий на компанию ${companyId}`}
              aria-label="Вопрос"
              value={askQ}
              onChange={(e) => setAskQ(e.target.value)}
            />
            <button className="btn" type="submit" disabled={askLoading}>
              Спросить
            </button>
          </form>

          <div className="chips" style={{ marginBottom: 12 }}>
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                className="filter"
                type="button"
                onClick={() => {
                  setAskQ(ex);
                  runAsk(ex);
                }}
              >
                {ex}
              </button>
            ))}
          </div>

          <AiDisclaimer compact />

          {askLoading && (
            <div className="panel brief--loading">
              <span className="spinner" /> Ищу в новостях и отчётах банка и
              формулирую ответ…
            </div>
          )}

          {askError && (
            <div className="state state--error" role="alert">
              <h3>Не удалось получить ответ</h3>
              <p>{askError}</p>
              <button
                className="btn"
                type="button"
                onClick={() => runAsk()}
              >
                Повторить
              </button>
            </div>
          )}

          {reversedPairs.length > 0 ? (
            <div>
              <div className="section-head">
                <h2>История вопросов · {reversedPairs.length}</h2>
                <a className="btn btn--text" href="#/chat">
                  Открыть в чатах →
                </a>
              </div>
              <div className="qa-hist">
                {reversedPairs.map(([u, a], idx) => (
                  <details
                    key={idx}
                    className="qa-hist__item"
                    open={openLatest && idx === 0}
                  >
                    <summary>
                      <span>{u.text}</span>
                      <small>{fmtDateTime(u.t)}</small>
                    </summary>
                    {a ? (
                      <ChatAnswerBlock entry={a} />
                    ) : (
                      <div className="chat__a chat__a--err">Ответа нет</div>
                    )}
                  </details>
                ))}
              </div>
            </div>
          ) : (
            <p className="small muted" style={{ marginTop: 16 }}>
              Здесь появится история ваших вопросов по компании {companyId}. Она
              же доступна в разделе «Чаты».
            </p>
          )}
        </>
      )}
    </div>
  );
};
