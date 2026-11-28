import React, { useState } from "react";
import { Info } from "lucide-react";
import { Status } from "@alfalab/core-components/status";
import type { EvidenceRecord, EventCard, ModelImportance } from "../../types/api";
import {
  MODEL_LEVEL,
  bestSentence,
  fmtDay,
  getUpcomingEffectiveDate,
  IMPACT,
  monthYear,
  ORIGIN,
  plural,
  short,
  unent,
} from "../../utils/format";
import { useAppStore } from "../../store/useAppStore";
import styles from "./Badges.module.css";

const IMPACT_STATUS_COLOR: Record<
  string,
  "red" | "green" | "orange" | "grey" | "blue"
> = {
  risk: "red",
  opportunity: "green",
  mixed: "orange",
  watch: "grey",
  uncertain: "grey",
};

export const ImpactTag: React.FC<{ impact?: string; label?: string }> = ({
  impact = "watch",
  label = IMPACT[impact] || "Под наблюдением",
}) => {
  const color = IMPACT_STATUS_COLOR[impact] || "grey";
  return (
    <Status
      view="muted-alt"
      color={color}
      size={20}
      shape="rounded"
      uppercase={false}
      className={`impact impact--${impact} ${styles.statusBadge}${color === "grey" ? ` ${styles.neutralBadge}` : ""}`}
    >
      {label}
    </Status>
  );
};

export const OriginTag: React.FC<{ origin?: string }> = ({ origin = "ai" }) => {
  return (
    <span className={`origin origin--${origin}`}>
      {ORIGIN[origin] || origin}
    </span>
  );
};

export const AiDisclaimer: React.FC<{
  compact?: boolean;
  showLegend?: boolean;
}> = ({ compact = false, showLegend = false }) => {
  return (
    <div
      className={`ai-disclaimer${compact ? " ai-disclaimer--compact" : ""}`}
      role="note"
      aria-label="Дисклеймер об использовании ИИ"
    >
      <Info size={compact ? 14 : 16} className="ai-disclaimer__ico" aria-hidden="true" />
      <div className="ai-disclaimer__body">
        <div className="ai-disclaimer__text">
          <b>Выводы ИИ не являются официальной позицией или индивидуальной рекомендацией Альфа-Банка.</b>{" "}
          {!compact &&
            "Подтверждённые факты, аналитика Центра макроэкономических исследований (ЦМИ) и выводы модели разделены визуально и текстово; ключевые утверждения снабжены ссылками на источники."}
        </div>
        {showLegend && (
          <div className="ai-disclaimer__legend">
            <span className="ai-disclaimer__pill ai-disclaimer__pill--fact">
              <b>Факт</b> — из новости и профиля компании
            </span>
            <span className="ai-disclaimer__pill ai-disclaimer__pill--bank">
              <b>Альфа-Банк</b> — цитаты из отчётов ЦМИ
            </span>
            <span className="ai-disclaimer__pill ai-disclaimer__pill--ai">
              <b>Вывод AI</b> — интерпретация модели, не позиция банка
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const EffectiveDateTag: React.FC<{ event: Partial<EventCard> }> = ({
  event,
}) => {
  const eff = getUpcomingEffectiveDate(event);
  if (!eff) return null;
  const { date, days } = eff;
  return (
    <a
      className={`eff-tag${days <= 30 ? " eff-tag--soon" : ""}`}
      href="#/calendar"
      title={`Дата вступления в силу: ${fmtDay(date)}`}
      onClick={(e) => e.stopPropagation()}
    >
      ⏱ в силу{" "}
      {days === 0
        ? "сегодня"
        : `через ${days} ${plural(days, "день", "дня", "дней")}`}
    </a>
  );
};

export const AiHoverBadge: React.FC<{
  whyText?: string;
  modelImportance?: ModelImportance | null;
}> = ({ whyText = "", modelImportance }) => {
  const [open, setOpen] = useState(false);
  const level = modelImportance
    ? MODEL_LEVEL[modelImportance.level] || modelImportance.level
    : null;
  return (
    <span
      className={styles.aiBadge}
      tabIndex={0}
      role="button"
      aria-expanded={open}
      aria-label="Почему эта новость в вашей ленте"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={(e) => {
        // не даём клику всплыть в карточку (иначе откроется превью)
        e.stopPropagation();
        // detail === 0 — синтетический клик с клавиатуры, его обрабатывает onKeyDown
        if (e.detail > 0) setOpen((v) => !v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }
      }}
    >
      AI
      {open && (whyText || level) && (
        <span
          className={`${styles.tooltipBox} ${styles.tooltipBoxDown}`}
          role="tooltip"
        >
          <span className={styles.tooltipTitle}>Почему это в вашей ленте</span>
          {whyText && <span className={styles.tooltipQuote}>{whyText}</span>}
          {level && (
            <span className={styles.tooltipQuote}>
              Важность по оценке модели: {level}
              {modelImportance?.reason
                ? ` — ${short(modelImportance.reason, 140)}`
                : ""}
            </span>
          )}
          <span className={styles.tooltipHint}>
            Вывод ИИ, не официальная позиция банка
          </span>
        </span>
      )}
    </span>
  );
};

export function getRefInfo(
  id: string,
  evidenceMap?: Record<string, EvidenceRecord>
): { label: string; cls: "news" | "bank" | "data"; tip: string } {
  const v = evidenceMap?.[id];
  const t = v?.type;
  const title = v ? unent(v.title) : id;
  if (t === "news") return { label: "Новость", cls: "news", tip: title };
  if (t === "related_news")
    return { label: "Связанная новость", cls: "news", tip: title };
  if (t === "bank_research")
    return {
      label: monthYear(v?.date)
        ? `Отчёт банка, ${monthYear(v?.date)}`
        : "Отчёт банка",
      cls: "bank",
      tip: title,
    };
  if (t === "exposure")
    return {
      label: short(String(title).replace(/^Экспозиция:\s*/, ""), 44),
      cls: "data",
      tip: `Фактор влияния на компанию: ${String(title).replace(
        /^Экспозиция:\s*/,
        ""
      )}`,
    };
  if (t === "counterparty")
    return { label: short(title, 44), cls: "data", tip: title };
  if (t === "company")
    return {
      label: short(title, 44),
      cls: "data",
      tip: `Данные о компании: ${title}`,
    };
  return { label: id, cls: "data", tip: title };
}

export const InlineCitations: React.FC<{
  ids?: string[];
  claimText?: string;
  evidenceMap?: Record<string, EvidenceRecord>;
  citeNumberMap: Record<string, number>;
}> = ({ ids, claimText = "", evidenceMap, citeNumberMap }) => {
  const openDrawer = useAppStore((s) => s.openDrawer);
  const [hoverId, setHoverId] = useState<string | null>(null);

  if (!ids || !ids.length) return null;
  const uniq = Array.from(new Set(ids)).slice(0, 4);

  return (
    <span className="cites">
      {uniq.map((id) => {
        const num = citeNumberMap[id] || "?";
        const r = getRefInfo(id, evidenceMap);
        const v = evidenceMap?.[id];
        const quote = v ? short(bestSentence(v.text, claimText), 240) : "";
        const tt = r.cls === "news" ? short(r.tip, 90) : r.label;

        return (
          <sup
            key={id}
            className={`cite cite--${r.cls}`}
            style={{ position: "relative" }}
            tabIndex={0}
            role="button"
            onMouseEnter={() => setHoverId(id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={(e) => {
              e.stopPropagation();
              if (v) {
                openDrawer({
                  kind: "evidence",
                  title: unent(v.title),
                  evidenceId: id,
                  evidence: v,
                  claimText,
                });
              }
            }}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && v) {
                e.preventDefault();
                openDrawer({
                  kind: "evidence",
                  title: unent(v.title),
                  evidenceId: id,
                  evidence: v,
                  claimText,
                });
              }
            }}
          >
            {num}
            {hoverId === id && (tt || quote) && (
              <span className={styles.tooltipBox} role="tooltip">
                <span className={styles.tooltipTitle}>{tt}</span>
                {quote && (
                  <span className={styles.tooltipQuote}>«{quote}»</span>
                )}
                <span className={styles.tooltipHint}>
                  Нажмите, чтобы открыть первоисточник
                </span>
              </span>
            )}
          </sup>
        );
      })}
    </span>
  );
};
