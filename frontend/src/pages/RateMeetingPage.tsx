import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, CalendarDays, ChevronDown, ClipboardCheck, Landmark, TrendingUp } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { fetchCalendar, rateMeetingImpact } from "../api/calendar";
import { useCompanyContext } from "../api/companyContext";
import { useAppStore } from "../store/useAppStore";
import { fmtDay, safeUrl, unent } from "../utils/format";
import styles from "./RateMeetingPage.module.css";

export function RateMeetingPage() {
  const { date } = useParams<{ date: string }>();
  const companyId = useAppStore((s) => s.companyId);
  const role = useAppStore((s) => s.role);
  const demo = useAppStore((s) => s.demo);
  const { data: context } = useCompanyContext(companyId, role);
  const { data, isPending, isError } = useQuery({
    queryKey: ["calendar-widget", companyId, demo],
    enabled: Boolean(companyId),
    queryFn: () => fetchCalendar(companyId, 90, demo),
  });
  const meeting = data?.items.find((item) => item.kind === "cbr" && item.date === date);
  const impact = rateMeetingImpact(context?.company.profile_flags);
  const source = safeUrl(data?.source_url);

  return (
    <div className={styles.page}>
      <Link className={styles.back} to="/home"><ArrowLeft size={16} aria-hidden="true" /> Главное для меня</Link>
      <header className={styles.hero}>
        <div>
          <div className={styles.label}><Landmark size={16} aria-hidden="true" /> Банк России</div>
          <h1>Заседание по ключевой ставке</h1>
        </div>
        {meeting && <time className={styles.date} dateTime={meeting.date}>
          <CalendarDays size={18} aria-hidden="true" /> {fmtDay(meeting.date)} {meeting.date.slice(0, 4)}
        </time>}
      </header>
      {!companyId ? <p className={styles.state}>Выберите компанию для разбора.</p>
        : isPending ? <p className={styles.state} role="status">Загружаем разбор…</p>
        : isError && !data ? <p className={styles.state}>Не удалось загрузить заседание.</p>
        : !meeting ? <p className={styles.state}>Заседание на эту дату не найдено среди ближайших дат.</p>
        : <>
          <div className={styles.grid}>
            <section className={styles.card}>
              <h2><TrendingUp size={18} aria-hidden="true" /> Влияние на компанию</h2>
              <p>{impact.title}.</p>
            </section>
            <section className={`${styles.card} ${styles.action}`}>
              <h2><ClipboardCheck size={18} aria-hidden="true" /> Что проверить до заседания</h2>
              <p>{impact.step}</p>
            </section>
          </div>
          {meeting.note && <details className={styles.context}>
            <summary>Контекст из прошлых выпусков <ChevronDown size={16} aria-hidden="true" /></summary>
            <p>{unent(meeting.note)}</p>
          </details>}
          {source && <a className={styles.source} href={source} target="_blank" rel="noopener noreferrer">
            Расписание Банка России <ArrowUpRight size={15} aria-hidden="true" />
          </a>}
        </>}
    </div>
  );
}
