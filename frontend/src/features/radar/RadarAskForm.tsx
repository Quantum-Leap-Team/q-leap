import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { askInsight, formatInsightAnswer } from "../../api/insightQuestions";
import { useAppStore } from "../../store/useAppStore";
import type { AssistResponse, InsightReport, ScoredEventItem } from "../../types/api";
import { saveInsightChat } from "../../utils/chatStorage";
import { isoNow, unent } from "../../utils/format";
import { ChatAnswerBlock } from "../chat/ChatAnswerBlock";

export function RadarAskForm({ item, focus }: { item: ScoredEventItem; focus: boolean }) {
  const [question, setQuestion] = useState("");
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<AssistResponse>();
  const [thread, setThread] = useState("");
  const inFlight = useRef(false);

  const submit = async () => {
    const { companyId, role, me, token, scope } = useAppStore.getState();
    const text = question.trim();
    if (!me || !token || !companyId || text.length < 2 || inFlight.current) return;
    inFlight.current = true;
    setError("");
    setPhase("Готовим разбор…");
    try {
      const eventId = item.event.id;
      const report = await api<InsightReport>("/api/v2/insights", {
        method: "POST",
        body: { company_id: companyId, event_id: eventId, role },
      });
      if (useAppStore.getState().token !== token) return;
      setPhase("Готовим ответ по разбору…");
      const reply = formatInsightAnswer(report, await askInsight(report.id, text, scope));
      const id = saveInsightChat(me.user.id, companyId, { eventId, role, insightId: report.id },
        unent(item.event.title), [
          { role: "user", text, t: isoNow() },
          { role: "ai", r: reply, t: isoNow() },
        ]);
      setThread(id);
      setAnswer(reply);
      setQuestion("");
    } catch (err) {
      setError(`Не удалось получить ответ. ${(err as Error).message}`);
    } finally {
      inFlight.current = false;
      setPhase("");
    }
  };

  return (
    <section className="preview__block radar-ask" aria-label="Вопрос по новости">
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label>
          <b>Уточнить у AI</b>
          <input className="alfa-input" placeholder="Что это меняет для моей компании?"
            value={question} onChange={(event) => setQuestion(event.target.value)}
            maxLength={500} disabled={Boolean(phase)}
            autoFocus={focus} />
        </label>
        <button className="btn btn--small" disabled={Boolean(phase) || question.trim().length < 2}>Спросить</button>
      </form>
      {phase && <p role="status">{phase}</p>}
      {error && <p role="alert">{error}</p>}
      {answer && <ChatAnswerBlock entry={{ role: "ai", r: answer, t: "" }} />}
      {thread && <Link to={`/chat?thread=${encodeURIComponent(thread)}`}>Открыть в «Чатах»</Link>}
    </section>
  );
}
