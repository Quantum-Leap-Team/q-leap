import { ArrowRight, ChevronRight, CircleAlert, FileText, TrendingUp } from "lucide-react";
import { Link } from "react-router-dom";
import type { ScoredEventItem } from "../../types/api";
import type { RadarPeriod } from "../../store/radarStore";
import { BRIEF_LABEL, fmtDay, newsHeadline } from "../../utils/format";
import styles from "./HomePriorities.module.css";

interface Props {
  period: RadarPeriod;
  onChangePeriod: (period: "day" | "week") => void;
  risks: ScoredEventItem[];
  opportunities: ScoredEventItem[];
  riskCount: number;
  opportunityCount: number;
  onOpenCategory: (category: "risk" | "opportunity") => void;
  onOpenSignal?: (item: ScoredEventItem) => void;
  onRunBrief?: () => void;
  briefLoading?: boolean;
}

function SignalRow({ item, onOpen }: { item: ScoredEventItem; onOpen?: (item: ScoredEventItem) => void }) {
  const signal = item.business_signal;
  const date = signal?.effective_date;
  return (
    <li className={styles.signal}>
      <Link className={styles.row} to={`/event/${encodeURIComponent(item.event.id)}`} onClick={(event) => {
        if (!onOpen || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        onOpen(item);
      }}>
        <strong className={styles.title}>{newsHeadline(item)}</strong>
        <div className={styles.rowEnd}>
          {date && <time dateTime={date} className={styles.date}>{fmtDay(date)}</time>}
          <ChevronRight size={16} aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

export function RadarNewsSummary({
  period, onChangePeriod, risks, opportunities, riskCount, opportunityCount, onOpenCategory, onOpenSignal, onRunBrief, briefLoading,
}: Props) {
  return (
    <div className={styles.inbox}>
      <header className={styles.header}>
        <h2>Сводка новостей</h2>
        <div className="seg" role="group" aria-label="Период сигналов">
          <button className="seg__btn" type="button" aria-pressed={period === "day"} onClick={() => onChangePeriod("day")}>День</button>
          <button className="seg__btn" type="button" aria-pressed={period === "week"} onClick={() => onChangePeriod("week")}>Неделя</button>
        </div>
      </header>
      <section className={styles.group}>
        <h2><button type="button" onClick={() => onOpenCategory("risk")}><CircleAlert className={styles.risk} size={17} aria-hidden="true" /> Риски <span className={styles.count}>{riskCount}</span> <ArrowRight className={styles.groupArrow} size={15} aria-hidden="true" /></button></h2>
        {risks.length ? (
          <ul>{risks.slice(0, 2).map((item) => <SignalRow key={item.event.id} item={item} onOpen={onOpenSignal} />)}</ul>
        ) : <p className={styles.empty}>Нет рисков за выбранный период.</p>}
      </section>
      <section className={styles.group}>
        <h2><button type="button" onClick={() => onOpenCategory("opportunity")}><TrendingUp className={styles.opportunity} size={17} aria-hidden="true" /> Возможности <span className={styles.count}>{opportunityCount}</span> <ArrowRight className={styles.groupArrow} size={15} aria-hidden="true" /></button></h2>
        {opportunities.length ? (
          <ul>{opportunities.slice(0, 1).map((item) => <SignalRow key={item.event.id} item={item} onOpen={onOpenSignal} />)}</ul>
        ) : <p className={styles.empty}>Нет возможностей за выбранный период.</p>}
      </section>
      {onRunBrief && (
        <div className={styles.inboxFoot}>
          <button
            type="button"
            className={styles.briefBtn}
            disabled={briefLoading}
            onClick={onRunBrief}
          >
            <FileText size={14} aria-hidden="true" />
            <span>Сводка за {BRIEF_LABEL[period] || BRIEF_LABEL.month}</span>
          </button>
        </div>
      )}
    </div>
  );
}
