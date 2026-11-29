import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { fetchBriefAudio, type BriefVoice } from "../../api/client";
import { Button } from "../../components/ui/Button";
import styles from "./decision.module.css";

export interface BriefingEntry {
  id: string;
  title: string;
  context?: string;
  open: () => void;
}

export function AudioBriefing({ scope, entries, nextStep }: {
  scope: string;
  entries: BriefingEntry[];
  nextStep?: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const audio = useRef<{ player: HTMLAudioElement; url: string } | null>(null);
  const [voice, setVoice] = useState<BriefVoice>("xenia");
  const timer = useRef<number | undefined>(undefined);
  const visible = entries.slice(0, 3);
  const clip = (value: string, limit: number) => value.trim().split(/\s+/).slice(0, limit).join(" ");
  const script = [
    clip(scope, 8),
    nextStep && `Ближайший шаг: ${clip(nextStep, 14)}`,
    ...visible.map(({ title, context }) => context
      ? `${clip(title, 19)}. Затрагивает: ${clip(context, 9)}`
      : clip(title, 24)),
  ].filter(Boolean).join(". ");

  function releaseAudio() {
    if (!audio.current) return;
    audio.current.player.pause();
    URL.revokeObjectURL(audio.current.url);
    audio.current = null;
  }

  useEffect(() => () => {
    request.current?.abort();
    window.clearTimeout(timer.current);
    releaseAudio();
  }, []);

  function stop() {
    window.clearTimeout(timer.current);
    releaseAudio();
    setPlaying(false);
  }

  async function playLocalFile() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const blob = await fetchBriefAudio(script, voice, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const player = new Audio(url);
      audio.current = { player, url };
      player.onended = stop;
      await player.play();
      if (controller.signal.aborted) return;
      setPlaying(true);
      timer.current = window.setTimeout(stop, 60_000);
    } catch {
      if (controller.signal.aborted) return;
      releaseAudio();
      setStatus("Не удалось озвучить брифинг выбранным голосом. Ниже есть текст.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (!visible.length) return null;
  return (
    <details className={`panel ${styles.audio}`}>
      <summary>Аудиобрифинг до 60 секунд</summary>
      <div>
        <div className="seg" role="group" aria-label="Голос аудиобрифинга">
          {([["xenia", "Женский"], ["eugene", "Мужской"]] as const).map(([value, label]) => (
            <button key={value} type="button" className="seg__btn" aria-pressed={voice === value}
              onClick={() => {
                if (voice === value) return;
                request.current?.abort();
                stop();
                setLoading(false);
                setStatus("");
                setVoice(value);
              }}>{label}</button>
          ))}
        </div>
        <Button compact variant="secondary" disabled={loading} onClick={playing ? stop : () => { setStatus(""); void playLocalFile(); }}>
          {playing ? <Square size={14} /> : <Play size={14} />} {playing ? "Остановить" : loading ? "Готовим аудио…" : "Слушать"}
        </Button>
        {status && <span className="small muted" role="status">{status}</span>}
      </div>
      <ol>
        {visible.map((entry) => <li key={entry.id}>
          <button className="portfolio-link" type="button" onClick={entry.open}>{entry.title}</button>
          {entry.context && <span className="small muted"> · {entry.context}</span>}
        </li>)}
      </ol>
      {nextStep && <p><b>Ближайший шаг</b> · {nextStep}</p>}
    </details>
  );
}
