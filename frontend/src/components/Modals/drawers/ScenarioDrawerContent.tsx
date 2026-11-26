import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { ScenarioSession } from "../../../types/api";
import { unent } from "../../../utils/format";
import { useAppStore } from "../../../store/useAppStore";

const SCENARIO_STATUS: Record<string, [string, string]> = {
  waiting: ["Ожидает", "muted"],
  processing: ["Обрабатывается", "watch"],
  ready: ["Разбор готов", "opportunity"],
  merged: ["Повтор — склеен", "muted"],
  noise: ["Не про бизнес", "muted"],
  error: ["Ошибка", "risk"],
};

export const ScenarioDrawerContent: React.FC = () => {
  const queryClient = useQueryClient();
  const role = useAppStore((s) => s.role);
  const setDemo = useAppStore((s) => s.setDemo);
  const closeDrawer = useAppStore((s) => s.closeDrawer);
  const [session, setSession] = useState<ScenarioSession | null>(null);
  const [seenArrived, setSeenArrived] = useState(-1);

  useEffect(() => {
    let active = true;
    api<{ session: ScenarioSession | null }>("/api/v2/scenario")
      .then((r) => {
        if (active) setSession(r.session);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session?.running) return;
    const timer = setTimeout(async () => {
      try {
        const r = await api<{ session: ScenarioSession | null }>("/api/v2/scenario");
        setSession(r.session);
        if (r.session && r.session.arrived !== seenArrived) {
          setSeenArrived(r.session.arrived);
          queryClient.invalidateQueries({ queryKey: ["feed"] });
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [session, seenArrived, queryClient]);

  const handleStart = async () => {
    setDemo(true);
    setSeenArrived(-1);
    const s = await api<ScenarioSession>("/api/v2/scenario/start", {
      method: "POST",
      body: { role },
    });
    setSession(s);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  const handleStop = async () => {
    await api("/api/v2/scenario/stop", { method: "POST", body: {} });
    setSession(null);
    queryClient.invalidateQueries({ queryKey: ["feed"] });
  };

  return (
    <div>
      <h2 id="drawerTitle">Сценарий для эксперта</h2>
      <p className="small">
        За ~30 секунд в систему поступят тестовые новости, составленные под темы ваших
        компаний, новость не про бизнес и повтор первой новости из другого источника. Каждая
        проходит тот же путь, что новость из RSS: классификация → склейка повторов →
        значимость для каждой компании → разбор. Важность и выводы не заданы заранее — их
        считает система; журнал шагов показан ниже, лента обновляется сама.
      </p>
      <p className="small muted">
        Новости помечены «Тестовый источник» и видны, пока включены демо-события.
      </p>
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="btn" type="button" onClick={handleStart}>
          {session ? "Повторить сценарий" : "Запустить сценарий"}
        </button>
        {session && (
          <button className="act" type="button" onClick={handleStop}>
            Завершить
          </button>
        )}
      </div>

      {session && (
        <div id="scBox" aria-live="polite" style={{ marginTop: 14 }}>
          <p className="small">
            <b>
              {session.arrived} из {session.total}
            </b>{" "}
            новостей поступило
            {session.running ? ", идёт обработка…" : ", сценарий завершён"}
          </p>
          <ol className="sc-list">
            {session.items.map((it, i) => {
              const [label, cls] = SCENARIO_STATUS[it.status] || [it.status, "muted"];
              return (
                <li key={i} className={`sc-item sc-item--${it.status}`}>
                  <div className="sc-item__head">
                    <span className={`impact impact--${cls}`}>{label}</span>
                    <b>{unent(it.title)}</b>
                  </div>
                  {it.steps?.length ? (
                    <ul className="sc-steps">
                      {it.steps.map((st, j) => (
                        <li key={j} className={st.ok ? "" : "risk"}>
                          <span className="muted">{st.t}</span> {unent(st.text)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="small muted">
                      поступит через{" "}
                      {Math.max(0, Math.round(it.due_sec - session.elapsed_sec))} с
                    </div>
                  )}
                  {it.insight_id && (
                    <a href={`#/insight/${it.insight_id}`} onClick={closeDrawer}>
                      Открыть разбор
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
};
