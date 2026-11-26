import { useState } from "react";
import { api } from "../../api/client";
import { isoNow } from "../../utils/format";
import { useCallback } from "react";

interface InlineQaEntry {
  id: string;
  question: string;
  answer?: string;
  origin?: string;
  evidence?: string[];
  error?: string;
  loading?: boolean;
  t: string;
}

export function useInsightQuestions() {
  // Inline Q&A chat state
  const [qaItems, setQaItems] = useState<InlineQaEntry[]>([]);
  const [qaInput, setQaInput] = useState("");
  const [qaBusy, setQaBusy] = useState(false);

  const reset = useCallback(() => {
    setQaItems([]);
    setQaInput("");
    setQaBusy(false);
  }, []);

  const ask = async (
    insightId: string,
    registerCites: (ids?: string[]) => void,
    presetQuestion?: string
  ) => {
    const q = (presetQuestion ?? qaInput).trim();
    if (!q || qaBusy) return;
    if (!presetQuestion) setQaInput("");
    const entryId = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = isoNow();
    setQaItems((prev) => [...prev, { id: entryId, question: q, loading: true, t: now }]);
    setQaBusy(true);
    try {
      const res = await api<{
        answer: string;
        origin?: string;
        evidence?: string[];
      }>(`/api/v2/insights/${encodeURIComponent(insightId)}/ask`, {
        method: "POST",
        body: { question: q },
      });
      registerCites(res.evidence);
      setQaItems((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                answer: res.answer,
                origin: res.origin || "ai",
                evidence: res.evidence || [],
                loading: false,
              }
            : item
        )
      );
    } catch (e) {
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
      setQaBusy(false);
    }
  };

  return { qaItems, qaInput, qaBusy, setQaInput, ask, reset };
}
