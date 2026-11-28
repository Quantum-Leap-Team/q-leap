import { api } from "./client";
import type { AssistResponse, EvidenceRecord, InsightReport } from "../types/api";
import { safeUrl } from "../utils/format";

interface InsightAnswer {
  answer: string;
  origin?: string;
  evidence?: string[];
  answer_sources?: Record<string, EvidenceRecord>;
}

export async function askInsight(insightId: string, question: string, scope?: string) {
  return api<InsightAnswer>(`/api/v2/insights/${encodeURIComponent(insightId)}/ask`, {
    method: "POST",
    body: { question },
    headers: scope ? { "X-Qleap-Scope": scope } : undefined,
  });
}

export function formatInsightAnswer(report: InsightReport, answer: InsightAnswer): AssistResponse {
  const sources = [...new Set(answer.evidence || [])].flatMap((id, n) => {
    const record = answer.answer_sources?.[id] || report.evidence?.[id];
    if (!record) return [];
    return [{
      n: n + 1,
      title: record.title,
      quote: record.text,
      source: record.source,
      date: record.date,
      event_id: record.event_id,
      link: record.link ? safeUrl(record.link) : undefined,
      type: record.type === "bank_research" ? "bank" : record.type,
    }];
  });
  return { answer: answer.answer, sources };
}
