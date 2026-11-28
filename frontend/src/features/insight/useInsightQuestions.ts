import { useState } from "react";
import { askInsight, formatInsightAnswer } from "../../api/insightQuestions";
import { useAppStore } from "../../store/useAppStore";
import type { EvidenceRecord, InsightReport } from "../../types/api";
import { saveInsightChat } from "../../utils/chatStorage";
import { useRef } from "react";
import { isoNow } from "../../utils/format";
import { useCallback } from "react";

interface InlineQaEntry {
  id: string;
  question: string;
  answer?: string;
  origin?: string;
  evidence?: string[];
  answerSources?: Record<string, EvidenceRecord>;
  error?: string;
  loading?: boolean;
  t: string;
}

export function useInsightQuestions() {
  // Inline Q&A chat state
  const [qaItems, setQaItems] = useState<InlineQaEntry[]>([]);
  const [qaInput, setQaInput] = useState("");
  const [qaBusy, setQaBusy] = useState(false);
  const request = useRef(0);
  const pending = useRef(false);

  const reset = useCallback(() => {
    request.current += 1;
    pending.current = false;
    setQaItems([]);
    setQaInput("");
    setQaBusy(false);
  }, []);

  const ask = async (
    report: InsightReport,
    registerCites: (ids?: string[]) => void,
    presetQuestion?: string
  ) => {
    const q = (presetQuestion ?? qaInput).trim();
    const { me, scope } = useAppStore.getState();
    if (q.length < 2 || pending.current || !me) return;
    pending.current = true;
    const generation = ++request.current;
    if (!presetQuestion) setQaInput("");
    const entryId = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = isoNow();
    setQaItems((prev) => [...prev, { id: entryId, question: q, loading: true, t: now }]);
    setQaBusy(true);
    try {
      const res = await askInsight(report.id, q, scope);
      saveInsightChat(me.user.id, report.company_id,
        { eventId: report.event_id, role: report.role, insightId: report.id },
        report.event.title, [
          { role: "user", text: q, t: now },
          { role: "ai", r: formatInsightAnswer(report, res), t: isoNow() },
        ]);
      if (generation !== request.current) return;
      registerCites(res.evidence);
      setQaItems((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                answer: res.answer,
                origin: res.origin || "ai",
                evidence: res.evidence || [],
                answerSources: res.answer_sources,
                loading: false,
              }
            : item
        )
      );
    } catch (e) {
      if (generation !== request.current) return;
      if (!presetQuestion) setQaInput(q);
      setQaItems((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                error: (e as Error).message || "Не удалось получить ответ",
                loading: false,
              }
            : item
        )
      );
    } finally {
      if (generation === request.current) {
        pending.current = false;
        setQaBusy(false);
      }
    }
  };

  return { qaItems, qaInput, qaBusy, setQaInput, ask, reset };
}
