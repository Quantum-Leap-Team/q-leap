import type { BriefSignal, CalendarEventItem, PeriodBriefResponse, ScoredEventItem } from "../../types/api";
import { newsHeadline, WEAK_RELEVANCE } from "../../utils/format";

function eventIds(item: ScoredEventItem): string[] {
  return [item.event.id, ...(item.story?.updates.map((update) => update.id) || [])];
}

function distinctSignals(items: ScoredEventItem[]) {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  return items.filter((item) => {
    const ids = eventIds(item);
    const headline = newsHeadline(item).trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
    const key = JSON.stringify([headline, item.impact, item.business_signal?.effective_date ?? null]);
    const duplicate = seenTitles.has(key) || ids.some((id) => seenIds.has(id));
    ids.forEach((id) => seenIds.add(id));
    seenTitles.add(key);
    return !duplicate;
  });
}

export interface HomeSummarySignal {
  item: ScoredEventItem;
  brief?: BriefSignal;
  deadline?: CalendarEventItem;
}

function confirmedDeadlineEventId(nearest?: CalendarEventItem) {
  return nearest?.kind === "norm" && nearest.applicability_confirmed ? nearest.event_id : undefined;
}

export function showSeparateHomeDecision(nearest: CalendarEventItem | undefined, {
  calendarLoading, feedLoading, hasNearestInSummary,
}: {
  calendarLoading: boolean;
  feedLoading: boolean;
  hasNearestInSummary: boolean;
}) {
  return !calendarLoading && !hasNearestInSummary && !(feedLoading && confirmedDeadlineEventId(nearest));
}

export function homeSummarySignals(items: ScoredEventItem[], nearest?: CalendarEventItem, brief?: PeriodBriefResponse) {
  const relevant = items.filter((item) =>
    item.relevance >= WEAK_RELEVANCE && ["risk", "mixed", "opportunity"].includes(item.impact),
  ).sort((a, b) => Number(b.risk_explanation?.severity === "high") - Number(a.risk_explanation?.severity === "high"));
  const deadlineId = confirmedDeadlineEventId(nearest);
  const deadlineItem = deadlineId ? relevant.find((item) => eventIds(item).includes(deadlineId)) : undefined;
  const prioritized = deadlineItem ? [deadlineItem, ...relevant.filter((item) => item !== deadlineItem)] : relevant;
  const briefByEvent = new Map<string, BriefSignal>();
  if (brief?.status !== "draft") {
    for (const signal of brief?.executive?.signals || []) {
      for (const ref of signal.events) {
        const id = brief?.events?.[ref]?.id;
        if (id && !briefByEvent.has(id)) briefByEvent.set(id, signal);
      }
    }
  }

  const seenBriefs = new Set<string>();
  const ordered: HomeSummarySignal[] = distinctSignals(prioritized).flatMap((item) => {
    const matched = eventIds(item).map((id) => briefByEvent.get(id)).find((signal) => signal?.impact === item.impact);
    if (matched && seenBriefs.has(matched.id)) return [];
    if (matched) seenBriefs.add(matched.id);
    return [{ item, brief: matched, deadline: item === deadlineItem ? nearest : undefined }];
  });
  const risks = ordered.filter((row) => row.item.impact !== "opportunity").slice(0, 3);
  const opportunities = ordered.filter((row) => row.item.impact === "opportunity").slice(0, 2);
  return { risks, opportunities, hasNearestInSummary: [...risks, ...opportunities].some((row) => row.deadline) };
}
