import { FinancialDecision } from "../features/decision/FinancialDecision";
import { api } from "../api/client";
import type { AssistResponse } from "../types/api";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  ClipboardCheck,
  Landmark,
  Plus,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Minus,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { fetchCalendar, rateMeetingImpact } from "../api/calendar";
import { useCompanyContext } from "../api/companyContext";
import { useAddTask } from "../features/actions/useAddTask";
import type { RateMeetingSection } from "../features/calendar/calendarDates";
import { useAppStore } from "../store/useAppStore";
import { daysTo, fmtDay, OWNER, plural, safeUrl, unent } from "../utils/format";
import styles from "./RateMeetingPage.module.css";

export function RateMeetingPage({ section }: { section: RateMeetingSection }) {
  const { date } = useParams<{ date: string }>();
  const me = useAppStore((s) => s.me);
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);
  const tasks = useAppStore((s) => s.tasks);
  const openChat = useAppStore((s) => s.openChat);
  const { addTask, addingTask } = useAddTask();

  const { data: context } = useCompanyContext(companyId, role);
  const { data, isPending, isError } = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
  });

  const meeting = data?.items.find((item) => item.kind === "cbr" && item.date === date);
  const impact = rateMeetingImpact(context?.company.profile_flags);
  const source = safeUrl(data?.source_url);
  const compName =
    me?.companies?.find((c) => c.id === companyId)?.demo_label ||
    context?.company.demo_label ||
    companyId;

  const daysLeft = meeting ? daysTo(meeting.date) : null;
  const countdown =
    daysLeft === null
      ? ""
      : daysLeft === 0
        ? "сегодня"
        : daysLeft > 0
          ? `через ${daysLeft} ${plural(daysLeft, "день", "дня", "дней")}`
          : `${-daysLeft} ${plural(-daysLeft, "день", "дня", "дней")} назад`;

  const products = context?.company.products || [];
  const taskText = meeting
    ? `${impact.step} (заседание ЦБ ${fmtDay(meeting.date)})`
    : "";
  const hasTask = Boolean(
    taskText &&
      tasks.some(
        (t) => t.company_id === companyId && t.text === taskText && t.status !== "done"
      )
  );

  return (
    <div className={styles.page}>
      <Link className={styles.back} to={`/${section}`}>
        <ArrowLeft size={16} aria-hidden="true" /> {section === "home" ? "На главную" : "К календарю"}
      </Link>

      <header className={styles.hero}>
        <div>
          <div className={styles.label}>
            <Landmark size={16} aria-hidden="true" /> Банк России · {compName}
          </div>
          <h1>Заседание по ключевой ставке</h1>
        </div>
        <div className={styles.heroRight}>
          {meeting && (
            <time className={styles.date} dateTime={meeting.date}>
              <CalendarDays size={17} aria-hidden="true" />
              <span>
                {fmtDay(meeting.date)} {meeting.date.slice(0, 4)}
                {countdown ? ` · ${countdown}` : ""}
              </span>
            </time>
          )}
          {meeting && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() =>
                openChat(
                  `Заседание ЦБ по ключевой ставке ${fmtDay(meeting.date)}: какие конкретные риски и действия для нашей компании?`,
                  true
                )
              }
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Уточнить у AI</span>
            </button>
          )}
        </div>
      </header>

      {!companyId ? (
        <p className={styles.state}>Выберите компанию для разбора.</p>
      ) : isPending ? (
        <p className={styles.state} role="status">
          Загружаем разбор…
        </p>
      ) : isError && !data ? (
        <p className={styles.state}>Не удалось загрузить заседание.</p>
      ) : !meeting ? (
        <p className={styles.state}>
          Заседание на эту дату не найдено среди ближайших дат.
        </p>
      ) : (
        <>
          <FinancialDecision key={`${companyId}:${meeting.date}`} kind="rate" action={impact.step}
            qualitative={impact.title}
            ask={(question) => api<AssistResponse>("/api/v2/assist", {
              method: "POST",
              body: { company_id: companyId, question: `Заседание Банка России ${meeting.date}. ${question}` },
            })} />
          <div className={styles.grid}>
            <section className={styles.card}>
              <h2>
                <TrendingUp size={18} aria-hidden="true" /> Влияние на компанию
              </h2>
              <p>{impact.title}.</p>
              {products.length > 0 && (
                <div className={styles.pills}>
                  {products.slice(0, 4).map((p) => (
                    <span key={p} className="chip">
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className={`${styles.card} ${styles.action}`}>
              <h2>
                <ClipboardCheck size={18} aria-hidden="true" /> Что проверить до{" "}
                {fmtDay(meeting.date)}
              </h2>
              <p>{impact.step}</p>
              <div className={styles.actionFoot}>
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={hasTask || addingTask}
                  onClick={() =>
                    void addTask({
                      company_id: companyId,
                      event_id: `cbr_${meeting.date}`,
                      text: taskText,
                      owner: OWNER[role] || "",
                      priority: "high",
                    })
                  }
                >
                  {hasTask ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>Уже в задачах</span>
                    </>
                  ) : (
                    <>
                      <Plus size={14} aria-hidden="true" />
                      <span>Поставить в задачи</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          </div>

          <section className={styles.card}>
            <h2>Сценарии решения ЦБ для баланса</h2>
            <div className={styles.scenarios}>
              <div className={`${styles.scen} ${styles.scenRisk}`}>
                <div className={styles.scenHead}>
                  <TrendingUp size={14} aria-hidden="true" />
                  <b>Повышение ставки</b>
                </div>
                <p>
                  Удорожание новых кредитных траншей и плавающих ставок. Стоит заранее
                  зафиксировать лимиты и проверить ковенанты.
                </p>
              </div>
              <div className={styles.scen}>
                <div className={styles.scenHead}>
                  <Minus size={14} aria-hidden="true" />
                  <b>Без изменений</b>
                </div>
                <p>
                  Сохранение текущей стоимости долга и высокой доходности по депозитам
                  и свободным остаткам.
                </p>
              </div>
              <div className={`${styles.scen} ${styles.scenOpp}`}>
                <div className={styles.scenHead}>
                  <TrendingDown size={14} aria-hidden="true" />
                  <b>Снижение ставки</b>
                </div>
                <p>
                  Окно для рефинансирования кредитного портфеля и пересмотра условий
                  лизинга и оборотного финансирования.
                </p>
              </div>
            </div>
          </section>

          {meeting.note && (
            <section className={styles.card}>
              <h2>Позиция ЦМИ Альфа-Банка</h2>
              <blockquote className={styles.quote}>
                {unent(meeting.note)}
              </blockquote>
            </section>
          )}

          {source && (
            <a
              className={styles.source}
              href={source}
              target="_blank"
              rel="noopener noreferrer"
            >
              Официальное расписание Банка России{" "}
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          )}
        </>
      )}
    </div>
  );
}
